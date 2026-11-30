package dev.aidropshipping.bffaimarketing.aliexpress;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withSuccess;

import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.test.web.client.MockRestServiceServer;
import org.springframework.web.client.RestClient;

class OsmAddressFallbackClientTests {

    @Test
    void verifiesAnExactBuildingAndIgnoresApartmentNumber() {
        RestClient.Builder builder = RestClient.builder().baseUrl("https://nominatim.example");
        MockRestServiceServer server = MockRestServiceServer.bindTo(builder).build();
        server.expect(request -> {
            var uri = request.getURI();
            assertThat(uri.getPath()).isEqualTo("/search");
            assertThat(uri.getQuery()).contains("postalcode=05-420", "city=J", "street=Klon");
        }).andRespond(withSuccess("""
                [{"address":{"country_code":"pl","postcode":"05-420","town":"Józefów",
                "road":"Klonowa","house_number":"7B","state":"województwo mazowieckie"}}]
                """, MediaType.APPLICATION_JSON));
        OsmAddressFallbackClient client = new OsmAddressFallbackClient(builder.build());
        AliExpressBffController.CustomerShippingAddressRequest address = new AliExpressBffController.CustomerShippingAddressRequest(
                "Jan Kowalski", "+48123123123", "jan@example.com", "PL", null,
                "Józefów", "Ul. Klonowa 7b/2", null, "05-420");

        assertThat(client.verifiedProvince(address)).contains("mazowieckie");
        assertThat(client.verifiedProvince(address)).contains("mazowieckie");
        server.verify();
    }

    @Test
    void postalCodeProvinceRequiresEveryExactPostalCodeToAgree() {
        RestClient.Builder builder = RestClient.builder().baseUrl("https://nominatim.example");
        MockRestServiceServer server = MockRestServiceServer.bindTo(builder).build();
        server.expect(request -> {
            assertThat(request.getURI().getQuery()).contains("postalcode=70-001").doesNotContain("street=");
        }).andRespond(withSuccess("""
                [{"address":{"country_code":"pl","postcode":"70-001","city":"Szczecin","state":"województwo zachodniopomorskie"}},
                 {"address":{"country_code":"pl","postcode":"70-002","city":"Szczecin","state":"województwo pomorskie"}}]
                """, MediaType.APPLICATION_JSON));
        OsmAddressFallbackClient client = new OsmAddressFallbackClient(builder.build());

        assertThat(client.postalProvince("70-001")).contains("zachodniopomorskie");
        server.verify();
        assertThat(OsmAddressFallbackClient.postalCodeProvince(java.util.List.of(
                java.util.Map.of("address", java.util.Map.of("country_code", "pl", "postcode", "70-001", "state", "województwo zachodniopomorskie")),
                java.util.Map.of("address", java.util.Map.of("country_code", "pl", "postcode", "70-001", "state", "województwo pomorskie"))
        ), "70001")).isEmpty();
        // Wynik z tym kodem bez województwa — nie potwierdza.
        assertThat(OsmAddressFallbackClient.postalCodeProvince(java.util.List.of(
                java.util.Map.of("address", java.util.Map.of("country_code", "pl", "postcode", "70-001", "state", "województwo zachodniopomorskie")),
                java.util.Map.of("address", java.util.Map.of("country_code", "pl", "postcode", "70-001"))
        ), "70001")).isEmpty();
        // Pełna strona wyników — mogło zostać coś poza nią.
        java.util.List<java.util.Map<String, Object>> full = new java.util.ArrayList<>();
        for (int i = 0; i < OsmAddressFallbackClient.POSTAL_LIMIT; i++) {
            full.add(java.util.Map.of("address", java.util.Map.of("country_code", "pl", "postcode", "70-001", "state", "województwo zachodniopomorskie")));
        }
        assertThat(OsmAddressFallbackClient.postalCodeProvince(full, "70001")).isEmpty();
    }
}
