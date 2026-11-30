package dev.aidropshipping.bffaimarketing.aliexpress;

import java.text.Normalizer;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.function.Supplier;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import dev.aidropshipping.bffaimarketing.config.AddressCacheProperties;

/**
 * Polish delivery address before an AliExpress order: province for AliExpress and an obvious postal-code typo fixed.
 *
 * <p>The address cache (PRG) is incomplete: its source no longer serves WFS, and whole cities are
 * missing (Szczecin had about 3 thousand of its points; the town of Józefów is absent while two villages of that name
 * elsewhere are present). A street, building, postal code or city unknown to the cache is therefore no evidence of
 * a wrong address. A house number written alone (“48”, city Testowo) gets the locality's only street with that number
 * from the cache, or the village name when the village has no streets. A paid order stops here only when the address
 * is incomplete (no postal code, city or house number, or a house number alone whose street cannot be determined) or
 * when no source knows the province. Whether the city lies in that province is AliExpress's call: the exchange
 * matches the city in AliExpress's own locality tree (about 56 thousand places) and AliExpress rejects what it cannot
 * place.
 */
@Service
@RequiredArgsConstructor
@Slf4j
class AliExpressShippingAddressValidationService {

    static final String POSTAL_CITY_MISSING = "postal_city:missing";
    static final String BUILDING_MISSING = "building:missing";
    static final String STREET_MISSING = "street:missing";
    static final String PROVINCE_UNKNOWN = "province:unknown";

    private static final int POSTAL_PLACE_LIMIT = 20;
    private static final int CITY_PLACE_LIMIT = 50;
    private static final int STREET_LIMIT = 50;
    /**
     * The house number itself at the start of a number-only line: “48” in “48/2”, “12A” in “12a m. 4” and in “12 A”,
     * but “12” in “12 m. 4” and “12 m 4” (a letter before a dot or a number is the flat marker, not a suffix).
     */
    private static final Pattern HOUSE_NUMBER = Pattern.compile("(?u)^(\\d+)(?:\\s*(\\p{L})(?![\\p{L}.]|\\s*\\d))?");
    private static final Pattern LETTER = Pattern.compile("(?u)\\p{L}");
    /** A house number alone, optionally with the flat: “7/2”, “12A”, “5-7”, “12 m. 4”. */
    private static final Pattern BUILDING_ONLY = Pattern.compile(
            "(?iu)^\\d+\\s*\\p{L}?(?:\\s*[/-]\\s*[\\p{L}\\d]+)?(?:\\s*,?\\s*(?:m|lok|mieszk)\\.?\\s*\\d+\\p{L}?)?$");
    /** A flat number alone: “m. 4”, “lok. 7”, “mieszk. 2”. */
    private static final Pattern FLAT_ONLY = Pattern.compile("(?iu)^(?:m|lok|mieszk)\\.?\\s*\\d+\\p{L}?$");
    private static final Pattern STREET_TYPE = Pattern.compile("(?iu)^(?:ul(?:ica)?|al(?:eja|eje)?|os(?:iedle)?|pl(?:ac)?)\\.?\\s+");
    private static final Pattern NUMBER_AFTER_NAME = Pattern.compile("(?u)\\p{L}\\D*\\d");
    private static final Pattern STREET_AND_BUILDING = Pattern.compile(
            "(?iu)^\\s*(?:(?:ul(?:ica)?|al(?:eja|eje)?|os(?:iedle)?|pl(?:ac)?)\\.?\\s+)?(.+?)\\s+(\\d+[\\p{L}]?)(?:\\s*/\\s*[\\p{L}\\d-]+)?\\s*$");

    private final AddressCacheProperties properties;
    private final AddressCacheClient client;
    private final OsmAddressFallbackClient fallback;

    AliExpressBffController.CustomerShippingAddressRequest validateAndEnrich(
            AliExpressBffController.CustomerShippingAddressRequest address
    ) {
        if (!properties.enabled() || address == null || !"PL".equalsIgnoreCase(address.countryIsoCode())) {
            return address;
        }

        AddressCacheClient.AddressValidationResponse response = lookup(() -> client.validate(
                new AddressCacheClient.AddressValidationRequest(
                        address.addressLine1(),
                        address.zipCode(),
                        address.city(),
                        null,
                        null,
                        address.addressLine2()
                )));
        if (response == null) {
            if (properties.failOnUnavailable()) {
                throw unavailable();
            }
            return address;
        }

        double confidence = response.confidence();
        if (response.valid() && confidence >= properties.minimumConfidence()) {
            log.info(
                    "AliExpress shipping address accepted confidence={} requiredConfidence={}",
                    confidence,
                    properties.minimumConfidence()
            );
            return withProvince(address, address.zipCode(), province(address, response.matchedAddress()));
        }
        return recover(address, response);
    }

    /** The cache did not confirm the exact building — decide from what is known instead of rejecting. */
    private AliExpressBffController.CustomerShippingAddressRequest recover(
            AliExpressBffController.CustomerShippingAddressRequest address,
            AddressCacheClient.AddressValidationResponse response
    ) {
        List<String> checks = response.checks() == null ? List.of() : response.checks();
        String code = normalizePostalCode(address.zipCode());
        if (checks.contains(POSTAL_CITY_MISSING) || code.length() != 5 || !hasText(address.city())) {
            throw rejected(response, POSTAL_CITY_MISSING);
        }
        String building = buildingLine(address);
        if (building == null) {
            Optional<AliExpressBffController.CustomerShippingAddressRequest> completed = withStreetOfHouseNumber(address, response, code);
            if (completed.isPresent()) {
                return validateAndEnrich(completed.get());
            }
        }
        // No house number: no number after the street or village name (“Szpitalna”, “1 Maja”), a flat number
        // alone in the second line (“lok. 7”), or the cache read the whole first line as a street.
        if (building == null || (checks.contains(BUILDING_MISSING) && !BUILDING_ONLY.matcher(text(address.addressLine2())).matches())) {
            throw rejected(response, BUILDING_MISSING);
        }
        Reads reads = new Reads(address.city());

        if (checks.contains("postal_city:matched")) {
            // Postal code and city agree; the street or the building is not in the cache (new building,
            // another spelling, coverage gap). The courier delivers by what the customer wrote.
            String province = hasText(address.province()) ? address.province()
                    : response.matchedAddress() != null && hasText(response.matchedAddress().voivodeship())
                    ? response.matchedAddress().voivodeship()
                    : provinceFromCode(reads, address.city(), address.zipCode());
            return acceptedOrRejected(address, response, reads, province, "street_or_building_unknown");
        }

        List<AddressCacheClient.PostalPlaceResponse> codeRead = reads.get(
                () -> client.postalPlaces(address.zipCode(), null, POSTAL_PLACE_LIMIT));
        List<AddressCacheClient.PostalPlaceResponse> codePlaces = exactCode(codeRead, code);
        if (!codePlaces.isEmpty()) {
            // The postal code exists for another locality: the customer wrote the post town, the commune, a district
            // or a neighbouring village. The postal code decides the province.
            Set<String> codeProvinces = provinces(codePlaces);
            if (codeProvinces.size() > 1) {
                Set<String> cityProvinces = provinces(reads.cityPlaces());
                if (!cityProvinces.isEmpty()) {
                    codeProvinces.retainAll(cityProvinces);
                }
            }
            if (codeProvinces.size() == 1) {
                return accepted(address, address.zipCode(), codeProvinces.iterator().next(), "postal_code_of_other_locality", response);
            }
        } else {
            // A postal code the cache answered it does not know: a typo when the same city, street and building
            // have exactly one postal code from the same postal district. After a failed read nothing is corrected.
            if (codeRead != null) {
                Optional<String> corrected = correctedPostalCode(reads, address, building, code);
                if (corrected.isPresent()) {
                    String zip = corrected.get();
                    Set<String> provinces = provinces(reads.cityPlaces().stream()
                            .filter(place -> normalizePostalCode(place.postalCode()).equals(normalizePostalCode(zip))).toList());
                    String province = provinces.size() == 1 ? provinces.iterator().next() : provinceFromCode(reads, address.city(), zip);
                    if (hasText(province)) {
                        return accepted(address, zip, province, "postal_code_corrected", response);
                    }
                }
            }
            // Otherwise a coverage gap: the city's known postal codes from the same postal district.
            Set<String> district = provinces(reads.cityPlaces().stream()
                    .filter(place -> normalizePostalCode(place.postalCode()).startsWith(code.substring(0, 2))).toList());
            if (district.size() == 1) {
                return accepted(address, address.zipCode(), district.iterator().next(), "postal_code_unknown", response);
            }
        }
        return acceptedOrRejected(address, response, reads, null, "fallback");
    }

    /**
     * Province from the remaining sources, the least personal first: the postal code in OSM, the city alone in the
     * cache, then the exact building in OSM. No province after a failed cache read is an outage (503, retried),
     * not a verdict on the address.
     */
    private AliExpressBffController.CustomerShippingAddressRequest acceptedOrRejected(
            AliExpressBffController.CustomerShippingAddressRequest address,
            AddressCacheClient.AddressValidationResponse response,
            Reads reads,
            String province,
            String reason
    ) {
        if (hasText(province)) {
            return accepted(address, address.zipCode(), province, reason, response);
        }
        Optional<String> postal = fallback.postalProvince(address.zipCode());
        if (postal.isPresent()) {
            return accepted(address, address.zipCode(), postal.get(), "osm_postal_code", response);
        }
        Set<String> cityProvinces = provinces(reads.cityPlaces());
        if (cityProvinces.size() == 1) {
            return accepted(address, address.zipCode(), cityProvinces.iterator().next(), "city_only", response);
        }
        Optional<String> exact = fallback.verifiedProvince(address);
        if (exact.isPresent()) {
            return accepted(address, address.zipCode(), exact.get(), "osm_exact", response);
        }
        if (reads.failed && properties.failOnUnavailable()) {
            throw unavailable();
        }
        throw rejected(response, PROVINCE_UNKNOWN);
    }

    /** Province of an address the cache confirmed: explicit, from the matched point, from postal code + city, then OSM. */
    private String province(
            AliExpressBffController.CustomerShippingAddressRequest address,
            AddressCacheClient.AddressPointResponse matched
    ) {
        if (hasText(address.province())) {
            return address.province();
        }
        if (matched != null && hasText(matched.voivodeship())) {
            return matched.voivodeship();
        }
        Reads reads = new Reads(address.city());
        String province = provinceFromCode(reads, address.city(), address.zipCode());
        if (hasText(province)) {
            return province;
        }
        Optional<String> postal = fallback.postalProvince(address.zipCode());
        if (postal.isPresent()) {
            return postal.get();
        }
        Optional<String> exact = fallback.verifiedProvince(address);
        if (exact.isPresent()) {
            return exact.get();
        }
        if (reads.failed && properties.failOnUnavailable()) {
            throw unavailable();
        }
        throw new AliExpressBffValidationException(
                HttpStatus.UNPROCESSABLE_ENTITY,
                "shippingAddress.province",
                "Province could not be resolved from postal code and city"
        );
    }

    /** The only province of places with exactly this postal code and city (or this postal code alone). */
    private String provinceFromCode(Reads reads, String city, String zipCode) {
        String code = normalizePostalCode(zipCode);
        Set<String> provinces = provinces(exactCity(exactCode(
                reads.get(() -> client.postalPlaces(zipCode, city, POSTAL_PLACE_LIMIT)), code), city));
        if (provinces.isEmpty()) {
            provinces = provinces(exactCode(reads.get(() -> client.postalPlaces(zipCode, null, POSTAL_PLACE_LIMIT)), code));
        }
        return provinces.size() == 1 ? provinces.iterator().next() : null;
    }

    /**
     * The street (or village) with its house number as one line, or null without a house number. The number may
     * follow the name in the first line, stand alone in the second (“Ul. Juliusza Słowackiego” + “7/2”) or the lines
     * may be swapped. A flat number alone (“lok. 7”) and a number inside the street name (“1 Maja”) do not count.
     */
    static String buildingLine(AliExpressBffController.CustomerShippingAddressRequest address) {
        String first = text(address.addressLine1());
        String second = text(address.addressLine2());
        // A number-only first line (“48”, “12a”, “12 m. 4”) is not a name, whatever letters the number carries:
        // it counts only with the street or village name in the second line, and a flat number (“m. 4”) is not one.
        if (BUILDING_ONLY.matcher(first).matches()) {
            boolean name = LETTER.matcher(second).find() && !FLAT_ONLY.matcher(second).matches() && !BUILDING_ONLY.matcher(second).matches();
            return name ? second + " " + first : null;
        }
        String firstName = STREET_TYPE.matcher(first).replaceFirst("");
        if (NUMBER_AFTER_NAME.matcher(firstName).find()) {
            return first;
        }
        if (LETTER.matcher(firstName).find() && BUILDING_ONLY.matcher(second).matches()) {
            return first + " " + second;
        }
        return null;
    }

    /**
     * A house number alone in the first line (“48”) with the locality in the city field: the customer left out the
     * street, or the village has no streets. Testowo 39-990 has streets and building 48 only on Probna, so the line
     * becomes “Probna 48”; Atrapowo 39-990 has no streets, so “12” becomes “Atrapowo 12”. The cache decides: one
     * street with this number in this locality (this postal code first) gives that street; no point with this number
     * in a locality without named streets gives the locality. Several streets, or a locality with streets that does
     * not know the number, cannot be guessed and stop as {@code street:missing}. Any other line: empty.
     */
    private Optional<AliExpressBffController.CustomerShippingAddressRequest> withStreetOfHouseNumber(
            AliExpressBffController.CustomerShippingAddressRequest address,
            AddressCacheClient.AddressValidationResponse response,
            String code
    ) {
        String first = text(address.addressLine1());
        String second = text(address.addressLine2());
        Matcher number = HOUSE_NUMBER.matcher(first);
        boolean flatOrNothing = second.isEmpty() || BUILDING_ONLY.matcher(second).matches() || FLAT_ONLY.matcher(second).matches();
        if (!BUILDING_ONLY.matcher(first).matches() || !flatOrNothing || !number.find()) {
            return Optional.empty();
        }
        String houseNumber = (number.group(1) + (number.group(2) == null ? "" : number.group(2))).toUpperCase(Locale.ROOT);
        String city = normalizeText(address.city());
        Reads reads = new Reads(address.city());
        AddressCacheClient.PostalCodeResolutionResponse resolution = reads.get(() -> client.resolvePostalCode(
                address.city(), null, houseNumber, POSTAL_PLACE_LIMIT));
        List<AddressCacheClient.PostalCodeSuggestionResponse> candidates = resolution == null || resolution.candidates() == null
                ? List.of()
                : resolution.candidates().stream()
                        .filter(candidate -> candidate != null && city.equals(normalizeText(candidate.locality())))
                        .toList();
        List<AddressCacheClient.PostalCodeSuggestionResponse> sameCode = candidates.stream()
                .filter(candidate -> code.equals(normalizePostalCode(candidate.postalCode())))
                .toList();
        if (!sameCode.isEmpty()) {
            candidates = sameCode;
        }
        Map<String, String> streets = new LinkedHashMap<>();
        candidates.forEach(candidate -> streets.putIfAbsent(normalizeText(candidate.street()), text(candidate.street())));

        String line = null;
        if (streets.size() == 1) {
            String street = streets.values().iterator().next();
            line = (street.isEmpty() ? text(candidates.getFirst().locality()) : street) + " " + first;
        } else if (streets.isEmpty() && withoutNamedStreets(reads, address)) {
            line = text(address.city()) + " " + first;
        }
        if (line == null || !NUMBER_AFTER_NAME.matcher(line).find()) {
            if (reads.failed && properties.failOnUnavailable()) {
                throw unavailable();
            }
            throw rejected(response, STREET_MISSING);
        }
        log.info(
                "AliExpress shipping address street completed from the house number candidates={} confidence={}",
                candidates.size(),
                response.confidence()
        );
        return Optional.of(new AliExpressBffController.CustomerShippingAddressRequest(
                address.fullName(),
                address.phoneNumber(),
                address.email(),
                address.countryIsoCode(),
                address.province(),
                address.city(),
                line,
                address.addressLine2(),
                address.zipCode()
        ));
    }

    /** The cache knows the locality (this postal code first) and only street-less points in it. */
    private boolean withoutNamedStreets(Reads reads, AliExpressBffController.CustomerShippingAddressRequest address) {
        String city = normalizeText(address.city());
        List<AddressCacheClient.StreetResponse> byCode = sameLocality(
                reads.get(() -> client.streets(address.zipCode(), address.city(), null, STREET_LIMIT)), city);
        if (byCode.stream().anyMatch(place -> hasText(place.street()))) {
            return false;
        }
        List<AddressCacheClient.StreetResponse> whole = sameLocality(
                reads.get(() -> client.streets(null, address.city(), null, STREET_LIMIT)), city);
        if (reads.failed) {
            return false;
        }
        if (byCode.isEmpty()) {
            return !whole.isEmpty() && whole.stream().noneMatch(place -> hasText(place.street()));
        }
        // The same locality (SIMC) may have streets under another postal code; namesakes elsewhere do not count.
        Set<String> localities = new LinkedHashSet<>();
        byCode.forEach(place -> localities.add(text(place.simc())));
        return whole.stream().noneMatch(place -> localities.contains(text(place.simc())) && hasText(place.street()));
    }

    private List<AddressCacheClient.StreetResponse> sameLocality(List<AddressCacheClient.StreetResponse> places, String city) {
        return places == null ? List.of() : places.stream()
                .filter(place -> place != null && city.equals(normalizeText(place.locality())))
                .toList();
    }

    private Optional<String> correctedPostalCode(
            Reads reads, AliExpressBffController.CustomerShippingAddressRequest address, String building, String code) {
        Matcher parts = STREET_AND_BUILDING.matcher(building);
        if (!parts.matches()) {
            return Optional.empty();
        }
        AddressCacheClient.PostalCodeResolutionResponse resolution = reads.get(() -> client.resolvePostalCode(
                address.city(), parts.group(1), parts.group(2), 10));
        if (resolution == null || !resolution.unique() || !hasText(resolution.postalCode())) {
            return Optional.empty();
        }
        String resolved = normalizePostalCode(resolution.postalCode());
        if (resolved.length() != 5 || resolved.equals(code) || !resolved.startsWith(code.substring(0, 2))) {
            return Optional.empty();
        }
        return Optional.of(resolved.substring(0, 2) + "-" + resolved.substring(2));
    }

    /** Auxiliary cache reads for one address: a failed read means “unknown”, never a verdict, and is remembered. */
    private final class Reads {
        private final String city;
        private boolean failed;
        private List<AddressCacheClient.PostalPlaceResponse> cityPlaces;

        private Reads(String city) {
            this.city = city;
        }

        <T> T get(Supplier<T> call) {
            try {
                return call.get();
            } catch (AddressCacheUnavailableException exception) {
                failed = true;
                return null;
            }
        }

        List<AddressCacheClient.PostalPlaceResponse> cityPlaces() {
            if (cityPlaces == null) {
                cityPlaces = exactCity(get(() -> client.postalPlaces(null, city, CITY_PLACE_LIMIT)), city);
            }
            return cityPlaces;
        }
    }

    private AliExpressBffController.CustomerShippingAddressRequest accepted(
            AliExpressBffController.CustomerShippingAddressRequest address,
            String zipCode,
            String province,
            String reason,
            AddressCacheClient.AddressValidationResponse response
    ) {
        log.info(
                "AliExpress shipping address accepted without exact cache match reason={} confidence={} checks={}",
                reason,
                response.confidence(),
                response.checks()
        );
        return withProvince(address, zipCode, province);
    }

    /** Only the deciding check: the panel turns the first known check into one sentence for the operator. */
    private AliExpressAddressConfidenceException rejected(AddressCacheClient.AddressValidationResponse response, String check) {
        log.warn(
                "AliExpress shipping address rejected reason={} confidence={} requiredConfidence={}",
                check,
                response.confidence(),
                properties.minimumConfidence()
        );
        return new AliExpressAddressConfidenceException(
                response.confidence(),
                properties.minimumConfidence(),
                List.of(check),
                response.suggestions() == null ? List.of() : response.suggestions()
        );
    }

    private AliExpressBffController.CustomerShippingAddressRequest withProvince(
            AliExpressBffController.CustomerShippingAddressRequest address, String zipCode, String province) {
        String display = hasText(address.province()) ? address.province() : displayName(province);
        if (display.equals(address.province()) && zipCode.equals(address.zipCode())) {
            return address;
        }
        return new AliExpressBffController.CustomerShippingAddressRequest(
                address.fullName(),
                address.phoneNumber(),
                address.email(),
                address.countryIsoCode(),
                display,
                address.city(),
                address.addressLine1(),
                address.addressLine2(),
                zipCode
        );
    }

    private <T> T lookup(Supplier<T> call) {
        try {
            return call.get();
        } catch (AddressCacheUnavailableException exception) {
            if (properties.failOnUnavailable()) {
                throw unavailable();
            }
            return null;
        }
    }

    private List<AddressCacheClient.PostalPlaceResponse> exactCode(List<AddressCacheClient.PostalPlaceResponse> places, String code) {
        return places == null ? List.of() : places.stream()
                .filter(place -> place != null && code.equals(normalizePostalCode(place.postalCode())))
                .toList();
    }

    private List<AddressCacheClient.PostalPlaceResponse> exactCity(List<AddressCacheClient.PostalPlaceResponse> places, String city) {
        String expected = normalizeText(city);
        return places == null ? List.of() : places.stream()
                .filter(place -> place != null && expected.equals(normalizeText(place.locality())))
                .toList();
    }

    private Set<String> provinces(List<AddressCacheClient.PostalPlaceResponse> places) {
        Set<String> provinces = new LinkedHashSet<>();
        for (AddressCacheClient.PostalPlaceResponse place : places) {
            if (hasText(place.voivodeship())) {
                provinces.add(place.voivodeship().trim().toUpperCase(Locale.forLanguageTag("pl-PL")));
            }
        }
        return provinces;
    }

    private AliExpressBffValidationException unavailable() {
        return new AliExpressBffValidationException(
                HttpStatus.SERVICE_UNAVAILABLE,
                "shippingAddress",
                "Address validation service is unavailable"
        );
    }

    private String normalizePostalCode(String value) {
        return value == null ? "" : value.replaceAll("[^0-9]", "");
    }

    private String normalizeText(String value) {
        if (value == null) {
            return "";
        }
        String decomposed = Normalizer.normalize(value.trim().replace('ł', 'l').replace('Ł', 'L'), Normalizer.Form.NFKD)
                .replaceAll("\\p{M}", "");
        return decomposed.toLowerCase(Locale.ROOT).replaceAll("[^a-z0-9]", "");
    }

    private String displayName(String value) {
        String normalized = value.trim().toLowerCase(Locale.forLanguageTag("pl-PL"));
        if (normalized.isEmpty()) {
            return normalized;
        }
        return normalized.substring(0, 1).toUpperCase(Locale.forLanguageTag("pl-PL")) + normalized.substring(1);
    }

    private static String text(String value) {
        return value == null ? "" : value.strip();
    }

    private boolean hasText(String value) {
        return value != null && !value.isBlank();
    }
}
