package dev.aidropshipping.bffaimarketing.aliexpress;

import java.net.URI;
import java.text.Normalizer;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.function.Function;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.core.ParameterizedTypeReference;
import org.springframework.stereotype.Component;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.RestClientException;
import org.springframework.web.util.UriBuilder;

/** Second source for cache coverage gaps: the postal code alone, and as the last resort the exact building.
 * Source: OpenStreetMap contributors (ODbL), https://www.openstreetmap.org/copyright.
 */
@Component
class OsmAddressFallbackClient {

    private static final Pattern STREET_AND_BUILDING = Pattern.compile(
            "(?iu)^\\s*(?:ul(?:ica)?\\.?\\s+)?(.+?)\\s+(\\d+[\\p{L}]?)(?:\\s*/\\s*[\\p{L}\\d-]+)?\\s*$");
    private static final ParameterizedTypeReference<List<Map<String, Object>>> RESULTS =
            new ParameterizedTypeReference<>() {};
    private static final long CACHE_MILLIS = 24 * 60 * 60 * 1000L;
    private static final long REQUEST_INTERVAL_MILLIS = 1100L;
    static final int POSTAL_LIMIT = 40;

    private final RestClient client;
    private final Map<String, CachedProvince> cache = new ConcurrentHashMap<>();
    private long nextRequestAt;

    OsmAddressFallbackClient(@Qualifier("osmAddressRestClient") RestClient client) {
        this.client = client;
    }

    Optional<String> verifiedProvince(AliExpressBffController.CustomerShippingAddressRequest address) {
        Matcher parts = STREET_AND_BUILDING.matcher(address.addressLine1());
        if (!parts.matches()) return Optional.empty();

        String street = parts.group(1);
        String building = parts.group(2);
        String key = normalize(address.zipCode()) + "|" + normalize(address.city()) + "|"
                + normalize(street) + "|" + normalize(building);
        return search(key, builder -> builder.path("/search")
                        .queryParam("street", street + " " + building)
                        .queryParam("city", address.city())
                        .queryParam("postalcode", address.zipCode())
                        .queryParam("country", "Poland")
                        .queryParam("format", "jsonv2")
                        .queryParam("addressdetails", "1")
                        .queryParam("limit", "5")
                        .build(),
                results -> results.stream()
                        .map(result -> exactProvince(result, address, street, building))
                        .filter(Optional::isPresent)
                        .map(Optional::get)
                        .findFirst());
    }

    /**
     * Voivodeship of the postal code itself — sends only the postal code. Given only when OSM returned every place it
     * has for the code (fewer results than the limit) and each of them names the same voivodeship.
     */
    Optional<String> postalProvince(String zipCode) {
        String code = normalize(zipCode);
        if (code.length() != 5) return Optional.empty();
        return search("postal|" + code, builder -> builder.path("/search")
                        .queryParam("postalcode", zipCode.trim())
                        .queryParam("country", "Poland")
                        .queryParam("format", "jsonv2")
                        .queryParam("addressdetails", "1")
                        .queryParam("limit", String.valueOf(POSTAL_LIMIT))
                        .build(),
                results -> postalCodeProvince(results, code));
    }

    static Optional<String> postalCodeProvince(List<Map<String, Object>> results, String code) {
        if (results.size() >= POSTAL_LIMIT) return Optional.empty();
        Set<String> states = new LinkedHashSet<>();
        for (Map<String, Object> result : results) {
            if (!(result.get("address") instanceof Map<?, ?> found)) continue;
            if (!"pl".equals(normalize(found.get("country_code"))) || !code.equals(normalize(found.get("postcode")))) continue;
            String state = state(found);
            if (state.isBlank()) return Optional.empty();
            states.add(state.toLowerCase(Locale.forLanguageTag("pl-PL")));
        }
        return states.size() == 1 ? Optional.of(states.iterator().next()) : Optional.empty();
    }

    private Optional<String> search(String key, Function<UriBuilder, URI> uri,
                                    Function<List<Map<String, Object>>, Optional<String>> pick) {
        CachedProvince previous = cache.get(key);
        if (previous != null && previous.expiresAt() > System.currentTimeMillis()) {
            return previous.province();
        }

        synchronized (this) {
            previous = cache.get(key);
            if (previous != null && previous.expiresAt() > System.currentTimeMillis()) {
                return previous.province();
            }
            long delay = nextRequestAt - System.currentTimeMillis();
            if (delay > 0) {
                try {
                    Thread.sleep(delay);
                } catch (InterruptedException exception) {
                    Thread.currentThread().interrupt();
                    return Optional.empty();
                }
            }
            nextRequestAt = System.currentTimeMillis() + REQUEST_INTERVAL_MILLIS;
            try {
                List<Map<String, Object>> results = client.get().uri(uri).retrieve().body(RESULTS);
                Optional<String> province = results == null ? Optional.empty() : pick.apply(results);
                if (cache.size() > 10_000) cache.clear();
                cache.put(key, new CachedProvince(province, System.currentTimeMillis() + CACHE_MILLIS));
                return province;
            } catch (RestClientException exception) {
                return Optional.empty();
            }
        }
    }

    static Optional<String> exactProvince(
            Map<String, Object> result,
            AliExpressBffController.CustomerShippingAddressRequest requested,
            String street,
            String building
    ) {
        if (!(result.get("address") instanceof Map<?, ?> found)) return Optional.empty();
        if (!"pl".equals(normalize(found.get("country_code")))
                || !normalize(requested.zipCode()).equals(normalize(found.get("postcode")))
                || !normalize(street).equals(normalize(found.get("road")))
                || !normalize(building).equals(normalize(found.get("house_number")))) {
            return Optional.empty();
        }
        String city = normalize(requested.city());
        if (!(city.equals(normalize(found.get("city")))
                || city.equals(normalize(found.get("town")))
                || city.equals(normalize(found.get("village"))))) {
            return Optional.empty();
        }
        String state = state(found);
        return state.isBlank() ? Optional.empty() : Optional.of(state);
    }

    private static String state(Map<?, ?> found) {
        return String.valueOf(found.get("state") == null ? "" : found.get("state")).trim()
                .replaceFirst("(?iu)^województwo\\s+", "");
    }

    private static String normalize(Object value) {
        if (value == null) return "";
        return Normalizer.normalize(String.valueOf(value).trim(), Normalizer.Form.NFKD)
                .replaceAll("\\p{M}", "")
                .toLowerCase(Locale.ROOT)
                .replaceAll("[^a-z0-9]", "");
    }

    private record CachedProvince(Optional<String> province, long expiresAt) {}
}
