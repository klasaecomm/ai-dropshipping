package dev.aidropshipping.bffaimarketing.aliexpress;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.util.List;
import java.util.Map;
import java.util.Optional;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.http.HttpStatus;
import dev.aidropshipping.bffaimarketing.config.AddressCacheProperties;

@ExtendWith(MockitoExtension.class)
class AliExpressShippingAddressValidationServiceTests {

    @Mock
    private AddressCacheClient client;

    @Mock
    private OsmAddressFallbackClient fallback;

    @Test
    void enrichesMissingProvinceFromValidatedAddress() {
        when(client.validate(any())).thenReturn(validResponse("PODLASKIE"));
        AliExpressShippingAddressValidationService service = service(true);

        AliExpressBffController.CustomerShippingAddressRequest result = service.validateAndEnrich(address(null));

        assertThat(result.province()).isEqualTo("Podlaskie");
        ArgumentCaptor<AddressCacheClient.AddressValidationRequest> captor =
                ArgumentCaptor.forClass(AddressCacheClient.AddressValidationRequest.class);
        verify(client).validate(captor.capture());
        assertThat(captor.getValue()).isEqualTo(new AddressCacheClient.AddressValidationRequest(
                "Testowa Boczna 1",
                "18-500",
                "Kolno",
                null,
                null,
                "2"
        ));
        verify(client, never()).postalPlaces(any(), any(), any(Integer.class));
    }

    @Test
    void preservesExplicitProvinceAfterValidation() {
        when(client.validate(any())).thenReturn(validResponse("PODLASKIE"));
        AliExpressShippingAddressValidationService service = service(true);
        AliExpressBffController.CustomerShippingAddressRequest address = address("Podlaskie");

        assertThat(service.validateAndEnrich(address)).isSameAs(address);
        verify(client, never()).postalPlaces(any(), any(), any(Integer.class));
    }

    @Test
    void fallsBackToExactPostalPlaceWhenValidationHasNoProvince() {
        when(client.validate(any())).thenReturn(validResponse(null));
        when(client.postalPlaces("18-500", "Kolno", 20)).thenReturn(List.of(
                postalPlace("18-500", "Kolno", "PODLASKIE"),
                postalPlace("18-500", "Kolonia", "PODLASKIE")
        ));
        AliExpressShippingAddressValidationService service = service(true);

        assertThat(service.validateAndEnrich(address(null)).province()).isEqualTo("Podlaskie");
    }

    @Test
    void ambiguousPostalPlaceProvinceFallsBackToOsmPostalCode() {
        when(client.validate(any())).thenReturn(validResponse(null));
        when(client.postalPlaces("18-500", "Kolno", 20)).thenReturn(List.of(
                postalPlace("18-500", "Kolno", "PODLASKIE"),
                postalPlace("18500", "kolno", "MAZOWIECKIE")
        ));
        when(fallback.postalProvince("18-500")).thenReturn(Optional.of("podlaskie"));

        assertThat(service(true).validateAndEnrich(address(null)).province()).isEqualTo("Podlaskie");
    }

    @Test
    void rejectsProvinceThatNoSourceCanResolve() {
        when(client.validate(any())).thenReturn(validResponse(null));
        when(client.postalPlaces("18-500", "Kolno", 20)).thenReturn(List.of(
                postalPlace("18-500", "Kolno", "PODLASKIE"),
                postalPlace("18500", "kolno", "MAZOWIECKIE")
        ));

        assertThatThrownBy(() -> service(true).validateAndEnrich(address(null)))
                .isInstanceOfSatisfying(AliExpressBffValidationException.class, exception -> {
                    assertThat(exception.status()).isEqualTo(HttpStatus.UNPROCESSABLE_ENTITY);
                    assertThat(exception.field()).isEqualTo("shippingAddress.province");
                });
    }

    @Test
    void postalCodeDecidesProvinceWhenCacheKnowsTheCityOnlyElsewhere() {
        when(client.validate(any())).thenReturn(notMatched(List.of("Łomża")));
        when(client.postalPlaces("18-500", null, 20)).thenReturn(List.of(postalPlace("18-500", "Łomża", "PODLASKIE")));

        assertThat(service(true).validateAndEnrich(address(null)).province()).isEqualTo("Podlaskie");
        // Kod rozstrzyga sam — miasto (w spisie tylko wieś Kolno w mazowieckim) nie jest nawet czytane.
        verify(client, never()).postalPlaces(null, "Kolno", 50);
    }

    @Test
    void townMissingFromCacheWithSameNamedVillagesElsewhereGetsProvinceFromOsmPostalCode() {
        // Józefów 05-420: the cache has villages Józefów in łódzkie and zachodniopomorskie, not the town near Warsaw.
        when(client.validate(any())).thenReturn(notMatched(List.of()));
        AliExpressBffController.CustomerShippingAddressRequest address = address("Józefów", "Ul. Klonowa 7b/2", "05-420");
        when(client.postalPlaces("05-420", null, 20)).thenReturn(List.of());
        when(client.postalPlaces(null, "Józefów", 50)).thenReturn(List.of(
                postalPlace("95-061", "Józefów", "ŁÓDZKIE"),
                postalPlace("78-200", "Józefów", "ZACHODNIOPOMORSKIE")
        ));
        when(fallback.postalProvince("05-420")).thenReturn(Optional.of("mazowieckie"));

        assertThat(service(true).validateAndEnrich(address).province()).isEqualTo("Mazowieckie");
    }

    @Test
    void rejectsStreetNameWithDigitsButNoHouseNumber() {
        when(client.validate(any())).thenReturn(new AddressCacheClient.AddressValidationResponse(
                false, 0.8, null, List.of("postal_city:matched", "street:matched", "building:missing"), List.of()));

        assertThatThrownBy(() -> service(true).validateAndEnrich(address("Kup", "1 Maja", "46-082")))
                .isInstanceOfSatisfying(AliExpressAddressConfidenceException.class,
                        exception -> assertThat(exception.checks()).containsExactly("building:missing"));
    }

    @Test
    void recognisesHouseNumberAfterTheStreetOrVillageName() {
        for (String[] ok : new String[][]{{"Testowa Boczna 28/4", null}, {"1 Maja 5", null}, {"1 Maja", "5"}, {"ul. 3 Maja 12/4", null},
                {"Ul. Juliusza Słowackiego", "7/2"}, {"7/2", "Słowackiego"}, {"Biesiadki 19A", null}, {"Słowackiego 7 m. 2", null},
                {"Słowackiego", "7 m. 2"}}) {
            assertThat(AliExpressShippingAddressValidationService.buildingLine(address("X", ok[0], "00-001", ok[1]))).as(ok[0] + " / " + ok[1]).isNotNull();
        }
        for (String[] none : new String[][]{{"1 Maja", null}, {"ul. 3 Maja", null}, {"Szpitalna", null}, {"Szpitalna", "lokal"},
                {"Testowa Boczna", "lok. 7"}, {"Testowa Boczna", "m. 4"}, {"48", null}, {"12a", "2"}, {"12a", "2B"}, {"12 m. 4", null}, {"12", "m. 4"}}) {
            assertThat(AliExpressShippingAddressValidationService.buildingLine(address("X", none[0], "00-001", none[1]))).as(none[0] + " / " + none[1]).isNull();
        }
    }

    @Test
    void flatNumberInSecondLineIsNotAHouseNumber() {
        when(client.validate(any())).thenReturn(new AddressCacheClient.AddressValidationResponse(
                false, 0.8, validResponse("PODLASKIE").matchedAddress(), List.of("postal_city:matched", "street:matched", "building:missing"), List.of()));

        assertThatThrownBy(() -> service(true).validateAndEnrich(address("Kolno", "Testowa Boczna", "18-500", "lok. 7")))
                .isInstanceOfSatisfying(AliExpressAddressConfidenceException.class,
                        exception -> assertThat(exception.checks()).containsExactly("building:missing"));
    }

    @Test
    void correctsPostalCodeWithHouseNumberFromSecondLine() {
        when(client.validate(any())).thenReturn(notMatched(List.of()));
        when(client.postalPlaces("44-201", null, 20)).thenReturn(List.of());
        when(client.postalPlaces(null, "Rybnik", 50)).thenReturn(List.of(postalPlace("44-210", "Rybnik", "ŚLĄSKIE")));
        when(client.resolvePostalCode("Rybnik", "Juliusza Słowackiego", "7", 10))
                .thenReturn(new AddressCacheClient.PostalCodeResolutionResponse("44-210", true, List.of()));

        AliExpressBffController.CustomerShippingAddressRequest result =
                service(true).validateAndEnrich(address("Rybnik", "Ul. Juliusza Słowackiego", "44-201", "7/2"));

        assertThat(result.zipCode()).isEqualTo("44-210");
    }

    @Test
    void failedAuxiliaryReadIsUnknownAndNeverCorrectsThePostalCode() {
        when(client.validate(any())).thenReturn(notMatched(List.of()));
        when(client.postalPlaces("05-420", null, 20)).thenThrow(new AddressCacheUnavailableException(new RuntimeException("offline")));
        when(fallback.postalProvince("05-420")).thenReturn(Optional.of("mazowieckie"));

        AliExpressBffController.CustomerShippingAddressRequest result =
                service(true).validateAndEnrich(address("Józefów", "Ul. Klonowa 7b/2", "05-420"));

        assertThat(result.province()).isEqualTo("Mazowieckie");
        assertThat(result.zipCode()).isEqualTo("05-420");
        verify(client, never()).resolvePostalCode(any(), any(), any(), any(Integer.class));
    }

    @Test
    void outageWithoutAnyProvinceIsRetriedNotRejected() {
        when(client.validate(any())).thenReturn(notMatched(List.of()));
        when(client.postalPlaces(any(), any(), any(Integer.class))).thenThrow(new AddressCacheUnavailableException(new RuntimeException("offline")));

        assertThatThrownBy(() -> service(true).validateAndEnrich(address(null)))
                .isInstanceOfSatisfying(AliExpressBffValidationException.class,
                        exception -> assertThat(exception.status()).isEqualTo(HttpStatus.SERVICE_UNAVAILABLE));
    }

    @Test
    void acceptsHouseNumberWrittenInSecondLine() {
        when(client.validate(any())).thenReturn(new AddressCacheClient.AddressValidationResponse(
                false, 0.8, validResponse("ŚLĄSKIE").matchedAddress(), List.of("postal_city:matched", "street:matched", "building:missing"), List.of()));
        AliExpressBffController.CustomerShippingAddressRequest address = new AliExpressBffController.CustomerShippingAddressRequest(
                "Jan Kowalski", "+48123123123", "jan@example.com", "PL", null, "Rybnik", "Ul. Juliusza Słowackiego", "7/2", "44-210");

        assertThat(service(true).validateAndEnrich(address).province()).isEqualTo("Śląskie");
    }

    @Test
    void acceptsPostalCodeOfNeighbouringLocalityInTheSameProvince() {
        when(client.validate(any())).thenReturn(notMatched(List.of("Mierzyn")));
        AliExpressBffController.CustomerShippingAddressRequest address = address("Szczecin", "Spacerowa 5", "72-001");
        when(client.postalPlaces("72-001", null, 20)).thenReturn(List.of(postalPlace("72-001", "Mierzyn", "ZACHODNIOPOMORSKIE")));

        AliExpressBffController.CustomerShippingAddressRequest result = service(true).validateAndEnrich(address);

        assertThat(result.province()).isEqualTo("Zachodniopomorskie");
        assertThat(result.city()).isEqualTo("Szczecin");
        assertThat(result.zipCode()).isEqualTo("72-001");
    }

    @Test
    void acceptsCityKnownToCacheWhenPostalCodeIsMissingFromIt() {
        // The cache has neither 70-001 nor Aleja Testowa in Szczecin.
        when(client.validate(any())).thenReturn(notMatched(List.of()));
        AliExpressBffController.CustomerShippingAddressRequest address =
                address("Szczecin", "Aleja Testowa 12/3", "70-001");
        when(client.postalPlaces("70-001", null, 20)).thenReturn(List.of());
        when(client.postalPlaces(null, "Szczecin", 50)).thenReturn(List.of(
                postalPlace("71-042", "Szczecin", "ZACHODNIOPOMORSKIE"),
                postalPlace("70-893", "Szczecin", "ZACHODNIOPOMORSKIE"),
                postalPlace("78-400", "Szczecinek", "ZACHODNIOPOMORSKIE")
        ));
        when(client.resolvePostalCode("Szczecin", "Testowa", "12", 10))
                .thenReturn(new AddressCacheClient.PostalCodeResolutionResponse(null, false, List.of()));

        AliExpressBffController.CustomerShippingAddressRequest result = service(true).validateAndEnrich(address);

        assertThat(result.province()).isEqualTo("Zachodniopomorskie");
        assertThat(result.zipCode()).isEqualTo("70-001");
        assertThat(result.addressLine1()).isEqualTo("Aleja Testowa 12/3");
        verify(fallback, never()).postalProvince(any());
    }

    @Test
    void correctsPostalCodeTypoFromTheExactBuildingInTheSameCity() {
        when(client.validate(any())).thenReturn(notMatched(List.of()));
        AliExpressBffController.CustomerShippingAddressRequest address = address("Rybnik", "ul. Juliusza Słowackiego 7/2", "44-201");
        when(client.postalPlaces("44-201", null, 20)).thenReturn(List.of());
        when(client.postalPlaces(null, "Rybnik", 50)).thenReturn(List.of(postalPlace("44-210", "Rybnik", "ŚLĄSKIE")));
        when(client.resolvePostalCode("Rybnik", "Juliusza Słowackiego", "7", 10))
                .thenReturn(new AddressCacheClient.PostalCodeResolutionResponse("44-210", true, List.of()));

        AliExpressBffController.CustomerShippingAddressRequest result = service(true).validateAndEnrich(address);

        assertThat(result.zipCode()).isEqualTo("44-210");
        assertThat(result.province()).isEqualTo("Śląskie");
    }

    @Test
    void doesNotMovePostalCodeToAnotherPostalDistrict() {
        when(client.validate(any())).thenReturn(notMatched(List.of()));
        AliExpressBffController.CustomerShippingAddressRequest address = address("Warszawa", "Probna 5", "05-420");
        when(client.postalPlaces("05-420", null, 20)).thenReturn(List.of());
        when(client.postalPlaces(null, "Warszawa", 50)).thenReturn(List.of(postalPlace("00-001", "Warszawa", "MAZOWIECKIE")));
        when(client.resolvePostalCode("Warszawa", "Probna", "5", 10))
                .thenReturn(new AddressCacheClient.PostalCodeResolutionResponse("00-664", true, List.of()));

        AliExpressBffController.CustomerShippingAddressRequest result = service(true).validateAndEnrich(address);

        assertThat(result.zipCode()).isEqualTo("05-420");
        assertThat(result.province()).isEqualTo("Mazowieckie");
    }

    @Test
    void acceptsUnknownStreetOrBuildingWhenPostalCodeMatchesCity() {
        when(client.validate(any())).thenReturn(new AddressCacheClient.AddressValidationResponse(
                false, 0.65, validResponse("PODLASKIE").matchedAddress(), List.of("postal_city:matched", "street:not_matched"), List.of()));

        assertThat(service(true).validateAndEnrich(address(null)).province()).isEqualTo("Podlaskie");
    }

    @Test
    void rejectsAddressWithoutAnyHouseNumber() {
        when(client.validate(any())).thenReturn(new AddressCacheClient.AddressValidationResponse(
                false, 0.8, null, List.of("postal_city:matched", "street:matched", "building:missing"), List.of()));
        AliExpressBffController.CustomerShippingAddressRequest address = new AliExpressBffController.CustomerShippingAddressRequest(
                "Jan Kowalski", "+48123123123", "jan@example.com", "PL", null, "Kolno", "Testowa Boczna", null, "18-500");

        assertThatThrownBy(() -> service(true).validateAndEnrich(address))
                .isInstanceOfSatisfying(AliExpressAddressConfidenceException.class,
                        exception -> assertThat(exception.checks()).containsExactly("building:missing"));
    }

    @Test
    void rejectsMissingPostalCodeOrCity() {
        when(client.validate(any())).thenReturn(new AddressCacheClient.AddressValidationResponse(
                false, 0.0, null, List.of("postal_city:missing"), List.of()));

        assertThatThrownBy(() -> service(true).validateAndEnrich(address(null)))
                .isInstanceOfSatisfying(AliExpressAddressConfidenceException.class,
                        exception -> assertThat(exception.checks()).containsExactly("postal_city:missing"));
    }

    @Test
    void usesOsmPostalCodeWhenCacheKnowsNeitherCodeNorCity() {
        when(client.validate(any())).thenReturn(notMatched(List.of()));
        when(fallback.postalProvince("18-500")).thenReturn(Optional.of("podlaskie"));

        assertThat(service(true).validateAndEnrich(address(null)).province()).isEqualTo("Podlaskie");
    }

    @Test
    void acceptsExactSecondSourceMatchWhenPostalCodeIsMissingFromCache() {
        when(client.validate(any())).thenReturn(new AddressCacheClient.AddressValidationResponse(
                false, 0.2, null, List.of("postal_city:not_matched"), List.of()));
        AliExpressBffController.CustomerShippingAddressRequest address = new AliExpressBffController.CustomerShippingAddressRequest(
                "Jan Kowalski", "+48123123123", "jan@example.com", "PL", null,
                "Józefów", "ul. Klonowa 7B/2", null, "05-420");
        when(fallback.verifiedProvince(address)).thenReturn(Optional.of("mazowieckie"));

        assertThat(service(true).validateAndEnrich(address).province()).isEqualTo("Mazowieckie");
    }

    @Test
    void rejectsIncompleteCacheAddressWithoutExactSecondSourceMatch() {
        when(client.validate(any())).thenReturn(new AddressCacheClient.AddressValidationResponse(
                false, 0.2, null, List.of("postal_city:not_matched"), List.of()));
        when(fallback.verifiedProvince(any())).thenReturn(Optional.empty());

        assertThatThrownBy(() -> service(true).validateAndEnrich(address(null)))
                .isInstanceOf(AliExpressAddressConfidenceException.class);
    }

    @Test
    void secondSourceRequiresExactPostalCityStreetAndBuilding() {
        AliExpressBffController.CustomerShippingAddressRequest address = new AliExpressBffController.CustomerShippingAddressRequest(
                "Jan Kowalski", "+48123123123", "jan@example.com", "PL", null,
                "Józefów", "ul. Klonowa 7B/2", null, "05-420");
        Map<String, Object> osm = Map.of("address", Map.of(
                "country_code", "pl", "postcode", "05-420", "town", "Józefów",
                "road", "Klonowa", "house_number", "7B", "state", "województwo mazowieckie"));

        assertThat(OsmAddressFallbackClient.exactProvince(osm, address, "Klonowa", "7B"))
                .contains("mazowieckie");
        assertThat(OsmAddressFallbackClient.exactProvince(osm, address, "Klonowa", "28"))
                .isEmpty();
        assertThat(OsmAddressFallbackClient.exactProvince(osm, address, "Inna", "7B"))
                .isEmpty();
    }

    @Test
    void acceptsMatchedPostalCodeAndCityBelowRequiredConfidence() {
        when(client.validate(any())).thenReturn(validResponse("PODLASKIE", 0.919));

        assertThat(service(true).validateAndEnrich(address(null)).province()).isEqualTo("Podlaskie");
    }

    @Test
    void acceptsAddressAtRequiredConfidence() {
        when(client.validate(any())).thenReturn(validResponse("PODLASKIE", 0.92));
        AliExpressShippingAddressValidationService service = service(true);

        assertThat(service.validateAndEnrich(address(null)).province()).isEqualTo("Podlaskie");
    }

    @Test
    void failsClosedWhenAddressCacheIsUnavailable() {
        when(client.validate(any())).thenThrow(new AddressCacheUnavailableException(new RuntimeException("offline")));
        AliExpressShippingAddressValidationService service = service(true);

        assertThatThrownBy(() -> service.validateAndEnrich(address(null)))
                .isInstanceOfSatisfying(AliExpressBffValidationException.class, exception -> {
                    assertThat(exception.status()).isEqualTo(HttpStatus.SERVICE_UNAVAILABLE);
                    assertThat(exception.field()).isEqualTo("shippingAddress");
                });
    }

    @Test
    void leavesAddressUntouchedWhenCacheIsOptionalAndUnavailable() {
        when(client.validate(any())).thenThrow(new AddressCacheUnavailableException(new RuntimeException("offline")));
        AliExpressShippingAddressValidationService service = service(false);
        AliExpressBffController.CustomerShippingAddressRequest address = address(null);

        assertThat(service.validateAndEnrich(address)).isSameAs(address);
    }

    @Test
    void houseNumberAloneGetsTheOnlyStreetWithThatNumberInTheLocality() {
        // „48”, 39-990 Testowo: Testowo ma ulice, a budynek 48 stoi tylko przy Probnej.
        when(client.validate(any())).thenReturn(
                new AddressCacheClient.AddressValidationResponse(false, 0.45, null, List.of("postal_city:matched", "street:missing"), List.of()),
                new AddressCacheClient.AddressValidationResponse(true, 0.98, point("39-990", "Testowo", "Probna", "48"),
                        List.of("postal_city:matched", "street:matched", "building:matched"), List.of()));
        when(client.resolvePostalCode("Testowo", null, "48", 20)).thenReturn(new AddressCacheClient.PostalCodeResolutionResponse(
                "39-990", true, List.of(suggestion("39-990", "Testowo", "Probna"))));

        AliExpressBffController.CustomerShippingAddressRequest result =
                service(true).validateAndEnrich(address("Testowo", "48", "39-990"));

        assertThat(result.addressLine1()).isEqualTo("Probna 48");
        assertThat(result.addressLine2()).isNull();
        assertThat(result.province()).isEqualTo("Podkarpackie");
        ArgumentCaptor<AddressCacheClient.AddressValidationRequest> captor =
                ArgumentCaptor.forClass(AddressCacheClient.AddressValidationRequest.class);
        verify(client, times(2)).validate(captor.capture());
        assertThat(captor.getAllValues().get(1).rawAddress()).isEqualTo("Probna 48");
    }

    @Test
    void houseNumberAloneInVillageWithoutStreetsGetsTheVillageName() {
        // Atrapowo: dwie wsie bez ulic, numer 12 w obu — rozstrzyga kod pocztowy; flat w drugiej linii zostaje.
        when(client.validate(any())).thenReturn(
                new AddressCacheClient.AddressValidationResponse(false, 0.45, null, List.of("postal_city:matched", "street:missing"), List.of()),
                new AddressCacheClient.AddressValidationResponse(false, 0.65, point("39-990", "Atrapowo", "", "52A"),
                        List.of("postal_city:matched", "street:not_matched"), List.of()));
        when(client.resolvePostalCode("Atrapowo", null, "12A", 20)).thenReturn(new AddressCacheClient.PostalCodeResolutionResponse(
                null, false, List.of(suggestion("33-990", "Atrapowo", ""), suggestion("39-990", "Atrapowo", ""))));

        AliExpressBffController.CustomerShippingAddressRequest result =
                service(true).validateAndEnrich(address("Atrapowo", "12a", "39-990", "2"));

        assertThat(result.addressLine1()).isEqualTo("Atrapowo 12a");
        assertThat(result.addressLine2()).isEqualTo("2");
        assertThat(result.province()).isEqualTo("Podkarpackie");
    }

    @Test
    void houseNumberUnknownInVillageWithoutStreetsStillGetsTheVillageName() {
        when(client.validate(any())).thenReturn(
                new AddressCacheClient.AddressValidationResponse(false, 0.45, null, List.of("postal_city:matched", "street:missing"), List.of()),
                new AddressCacheClient.AddressValidationResponse(false, 0.65, point("39-990", "Atrapowo", "", "52A"),
                        List.of("postal_city:matched", "street:not_matched"), List.of()));
        when(client.resolvePostalCode("Atrapowo", null, "7", 20)).thenReturn(new AddressCacheClient.PostalCodeResolutionResponse(null, false, List.of()));
        when(client.streets("39-990", "Atrapowo", null, 50)).thenReturn(List.of(street("39-990", "Atrapowo", "", "0999001")));
        // Atrapowo pod innym kodem to inna wieś (inny SIMC) — jej ulice nie liczą się.
        when(client.streets(null, "Atrapowo", null, 50)).thenReturn(List.of(
                street("39-990", "Atrapowo", "", "0999001"), street("33-990", "Atrapowo", "Wzorcowa", "0999002")));

        assertThat(service(true).validateAndEnrich(address("Atrapowo", "7", "39-990")).addressLine1()).isEqualTo("Atrapowo 7");
    }

    @Test
    void sameLocalityWithStreetsUnderAnotherPostalCodeIsNotAVillageWithoutStreets() {
        when(client.validate(any())).thenReturn(
                new AddressCacheClient.AddressValidationResponse(false, 0.45, null, List.of("postal_city:matched", "street:missing"), List.of()));
        when(client.resolvePostalCode("Atrapowo", null, "7", 20)).thenReturn(new AddressCacheClient.PostalCodeResolutionResponse(null, false, List.of()));
        when(client.streets("39-990", "Atrapowo", null, 50)).thenReturn(List.of(street("39-990", "Atrapowo", "", "0999001")));
        when(client.streets(null, "Atrapowo", null, 50)).thenReturn(List.of(
                street("39-990", "Atrapowo", "", "0999001"), street("39-991", "Atrapowo", "Wzorcowa", "0999001")));

        assertThatThrownBy(() -> service(true).validateAndEnrich(address("Atrapowo", "7", "39-990")))
                .isInstanceOfSatisfying(AliExpressAddressConfidenceException.class,
                        exception -> assertThat(exception.checks()).containsExactly("street:missing"));
    }

    @Test
    void houseNumberLetterAfterSpaceIsPartOfTheNumberButFlatMarkerIsNot() {
        AddressCacheClient.AddressValidationResponse missingStreet =
                new AddressCacheClient.AddressValidationResponse(false, 0.45, null, List.of("postal_city:matched", "street:missing"), List.of());
        when(client.validate(any())).thenReturn(missingStreet);
        when(client.resolvePostalCode(any(), any(), any(), any(Integer.class)))
                .thenReturn(new AddressCacheClient.PostalCodeResolutionResponse(null, false, List.of()));
        when(client.streets(any(), any(), any(), any(Integer.class))).thenReturn(List.of(street("39-990", "Testowo", "Jesionowa")));

        for (String line : List.of("12 A", "12 m. 4", "12 m 4")) {
            assertThatThrownBy(() -> service(true).validateAndEnrich(address("Testowo", line, "39-990")))
                    .isInstanceOf(AliExpressAddressConfidenceException.class);
        }
        verify(client).resolvePostalCode("Testowo", null, "12A", 20);
        verify(client, times(2)).resolvePostalCode("Testowo", null, "12", 20);
    }

    @Test
    void houseNumberAloneOnSeveralStreetsCannotBeGuessed() {
        when(client.validate(any())).thenReturn(
                new AddressCacheClient.AddressValidationResponse(false, 0.45, null, List.of("postal_city:matched", "street:missing"), List.of()));
        when(client.resolvePostalCode("Testowo", null, "5", 20)).thenReturn(new AddressCacheClient.PostalCodeResolutionResponse(
                "39-990", true, List.of(suggestion("39-990", "Testowo", "Jesionowa"), suggestion("39-990", "Testowo", "Wzorcowa"))));

        assertThatThrownBy(() -> service(true).validateAndEnrich(address("Testowo", "5", "39-990")))
                .isInstanceOfSatisfying(AliExpressAddressConfidenceException.class,
                        exception -> assertThat(exception.checks()).containsExactly("street:missing"));
        verify(client, never()).streets(any(), any(), any(), any(Integer.class));
    }

    @Test
    void houseNumberAloneUnknownInTownWithStreetsCannotBeGuessed() {
        when(client.validate(any())).thenReturn(
                new AddressCacheClient.AddressValidationResponse(false, 0.45, null, List.of("postal_city:matched", "street:missing"), List.of()));
        when(client.resolvePostalCode("Testowo", null, "999", 20)).thenReturn(new AddressCacheClient.PostalCodeResolutionResponse(null, false, List.of()));
        when(client.streets("39-990", "Testowo", null, 50)).thenReturn(List.of(street("39-990", "Testowo", ""), street("39-990", "Testowo", "Jesionowa")));

        assertThatThrownBy(() -> service(true).validateAndEnrich(address("Testowo", "999", "39-990")))
                .isInstanceOfSatisfying(AliExpressAddressConfidenceException.class,
                        exception -> assertThat(exception.checks()).containsExactly("street:missing"));
    }

    @Test
    void houseNumberAloneDuringCacheOutageIsRetriedNotRejected() {
        when(client.validate(any())).thenReturn(
                new AddressCacheClient.AddressValidationResponse(false, 0.45, null, List.of("postal_city:matched", "street:missing"), List.of()));
        when(client.resolvePostalCode(any(), any(), any(), any(Integer.class)))
                .thenThrow(new AddressCacheUnavailableException(new RuntimeException("offline")));
        when(client.streets(any(), any(), any(), any(Integer.class)))
                .thenThrow(new AddressCacheUnavailableException(new RuntimeException("offline")));

        assertThatThrownBy(() -> service(true).validateAndEnrich(address("Testowo", "48", "39-990")))
                .isInstanceOfSatisfying(AliExpressBffValidationException.class,
                        exception -> assertThat(exception.status()).isEqualTo(HttpStatus.SERVICE_UNAVAILABLE));
    }

    private AddressCacheClient.AddressPointResponse point(String postalCode, String locality, String street, String building) {
        return new AddressCacheClient.AddressPointResponse(
                postalCode, locality, "0792290", street, null, building, "182003", "PODKARPACKIE", null, null);
    }

    private AddressCacheClient.PostalCodeSuggestionResponse suggestion(String postalCode, String locality, String street) {
        return new AddressCacheClient.PostalCodeSuggestionResponse(postalCode, locality, "0792290", street, "", "182003");
    }

    private AddressCacheClient.StreetResponse street(String postalCode, String locality, String street) {
        return street(postalCode, locality, street, "0792290");
    }

    private AddressCacheClient.StreetResponse street(String postalCode, String locality, String street, String simc) {
        return new AddressCacheClient.StreetResponse(postalCode, locality, simc, street, "", "182003");
    }

    private AliExpressShippingAddressValidationService service(boolean failOnUnavailable) {
        return new AliExpressShippingAddressValidationService(
                new AddressCacheProperties("http://address-cache", true, failOnUnavailable, 0.92),
                client,
                fallback
        );
    }

    private AliExpressBffController.CustomerShippingAddressRequest address(String province) {
        return new AliExpressBffController.CustomerShippingAddressRequest(
                "Jan Kowalski",
                "+48123123123",
                "jan@example.com",
                "PL",
                province,
                "Kolno",
                "Testowa Boczna 1",
                "2",
                "18-500"
        );
    }

    private AliExpressBffController.CustomerShippingAddressRequest address(String city, String line1, String zipCode) {
        return address(city, line1, zipCode, null);
    }

    private AliExpressBffController.CustomerShippingAddressRequest address(String city, String line1, String zipCode, String line2) {
        return new AliExpressBffController.CustomerShippingAddressRequest(
                "Jan Kowalski", "+48123123123", "jan@example.com", "PL", null, city, line1, line2, zipCode);
    }

    private AddressCacheClient.AddressValidationResponse notMatched(List<String> suggestions) {
        return new AddressCacheClient.AddressValidationResponse(false, 0.2, null, List.of("postal_city:not_matched"), suggestions);
    }

    private AddressCacheClient.AddressValidationResponse validResponse(String voivodeship) {
        return validResponse(voivodeship, 0.98);
    }

    private AddressCacheClient.AddressValidationResponse validResponse(String voivodeship, double confidence) {
        return new AddressCacheClient.AddressValidationResponse(
                true,
                confidence,
                new AddressCacheClient.AddressPointResponse(
                        "18-500",
                        "Kolno",
                        "0957420",
                        "Testowa Boczna",
                        "00001",
                        "1",
                        "200601",
                        voivodeship,
                        null,
                        null
                ),
                List.of("postal_city:matched", "street:matched", "building:matched"),
                List.of()
        );
    }

    private AddressCacheClient.PostalPlaceResponse postalPlace(
            String postalCode,
            String locality,
            String voivodeship
    ) {
        return new AddressCacheClient.PostalPlaceResponse(
                postalCode,
                locality,
                "0957420",
                "200601",
                voivodeship,
                null,
                null
        );
    }
}
