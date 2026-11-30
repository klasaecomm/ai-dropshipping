package dev.aidropshipping.bffaimarketing.aliexpress;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;

@SpringBootTest(properties = {
        "app.security.mock-token.enabled=true",
        "app.security.mock-token.token=test-token",
        "app.security.mock-token.extra-tokens=aliexpress-store-token",
        "app.security.mock-token.user-id=test-user",
        "app.security.mock-token.roles=META_ADS_ADMIN,META_ADS_BUYER,META_ADS_VIEWER,META_ADS_SYSTEM",
        "app.address-cache.enabled=true"
})
@AutoConfigureMockMvc
class AliExpressBffHttpContractTests {

    private static final String AUTHORIZATION = "Bearer test-token";
    private static final String ALIEXPRESS_STORE_AUTHORIZATION = "Bearer aliexpress-store-token";

    @Autowired
    private MockMvc mockMvc;

    @Autowired
    private AliExpressOrderRepository repository;

    @Autowired
    private AliExpressOrderIdempotencyRepository idempotencyRepository;

    @Autowired
    private AliExpressOrderAttemptRepository orderAttemptRepository;

    @Autowired
    private AliExpressProductFulfillmentEventRepository fulfillmentEventRepository;

    @MockitoBean
    private AliExpressExchangeClient client;

    @MockitoBean
    private AddressCacheClient addressCacheClient;

    @BeforeEach
    void cleanOrders() {
        fulfillmentEventRepository.deleteAll();
        orderAttemptRepository.deleteAll();
        idempotencyRepository.deleteAll();
        repository.deleteAll();
        when(addressCacheClient.validate(any())).thenReturn(new AddressCacheClient.AddressValidationResponse(
                true,
                0.98,
                new AddressCacheClient.AddressPointResponse(
                        "18-500",
                        "Kolno",
                        "0957420",
                        "Testowa Boczna",
                        "24628",
                        "28",
                        "200601",
                        "PODLASKIE",
                        "kolneński",
                        "Kolno"
                ),
                java.util.List.of("postal_city:matched", "street:matched", "building:matched"),
                java.util.List.of()
        ));
        when(addressCacheClient.cities(any(), any(Integer.class))).thenReturn(java.util.List.of(
                new AddressCacheClient.CitySuggestionResponse(
                        "Kolno",
                        "0957420",
                        "200601",
                        "PODLASKIE",
                        "kolneński",
                        "Kolno",
                        java.util.List.of("18-500")
                )
        ));
        when(addressCacheClient.streets(any(), any(), any(), any(Integer.class))).thenReturn(java.util.List.of(
                new AddressCacheClient.StreetResponse(
                        "18-500",
                        "Kolno",
                        "0957420",
                        "Testowa Boczna",
                        "24628",
                        "200601"
                )
        ));
        when(addressCacheClient.postalPlaces(any(), any(), any(Integer.class))).thenReturn(java.util.List.of(
                new AddressCacheClient.PostalPlaceResponse(
                        "18-500",
                        "Kolno",
                        "0957420",
                        "200601",
                        "PODLASKIE",
                        "kolneński",
                        "Kolno"
                )
        ));
        when(addressCacheClient.resolvePostalCode(any(), any(), any(), any(Integer.class)))
                .thenReturn(new AddressCacheClient.PostalCodeResolutionResponse(
                        "18-500",
                        true,
                        java.util.List.of(new AddressCacheClient.PostalCodeSuggestionResponse(
                                "18-500",
                                "Kolno",
                                "0957420",
                                "Testowa Boczna",
                                "24628",
                                "200601"
                        ))
                ));
    }

    @Test
    void placesAliExpressOrderThroughBff() throws Exception {
        when(client.post(
                eq(AUTHORIZATION),
                eq("/api/aliexpress/orders"),
                any(),
                any()
        )).thenReturn(Map.of("aliExpressOrderId", "SANDBOX-AE-1001"));

        mockMvc.perform(post("/bff/aliexpress/orders")
                        .header(HttpHeaders.AUTHORIZATION, AUTHORIZATION)
                        .header("Idempotency-Key", "order-create-key-1")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "shippingAddress": {
                                    "fullName": "Jan Kowalski",
                                    "phoneNumber": "+48123123123",
                                    "email": "jan@example.com",
                                    "countryIsoCode": "PL",
                                    "city": "Kolno",
                                    "addressLine1": "Testowa Boczna 28",
                                    "zipCode": "18-500"
                                  },
                                  "lines": [
                                    {
                                      "localProductId": "shop-product-1",
                                      "quantity": 2
                                    }
                                  ],
                                  "logisticsServiceName": "AliExpress Standard Shipping"
                                }
                                """))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.aliExpressOrderId").value("SANDBOX-AE-1001"));

        ArgumentCaptor<Map<String, Object>> payloadCaptor = ArgumentCaptor.captor();
        verify(client).post(
                eq(AUTHORIZATION),
                eq("/api/aliexpress/orders"),
                payloadCaptor.capture(),
                any()
        );
        org.assertj.core.api.Assertions.assertThat(payloadCaptor.getValue())
                .containsKey("externalOrderId")
                .containsEntry("logisticsServiceName", "AliExpress Standard Shipping");
        @SuppressWarnings("unchecked")
        Map<String, Object> shippingAddress = (Map<String, Object>) payloadCaptor.getValue().get("shippingAddress");
        org.assertj.core.api.Assertions.assertThat(shippingAddress).containsEntry("province", "Podlaskie");
        String externalOrderId = String.valueOf(payloadCaptor.getValue().get("externalOrderId"));
        var attempts = orderAttemptRepository.findAllByExternalOrderIdOrderByStartedAt(externalOrderId);
        org.assertj.core.api.Assertions.assertThat(attempts).hasSize(1);
        org.assertj.core.api.Assertions.assertThat(attempts.getFirst().getStatus()).isEqualTo("UPSTREAM_SUCCEEDED");
        org.assertj.core.api.Assertions.assertThat(attempts.getFirst().getRequestPayload()).contains("Podlaskie");
        org.assertj.core.api.Assertions.assertThat(attempts.getFirst().getResponsePayload()).contains("SANDBOX-AE-1001");
        var events = fulfillmentEventRepository.findAllByLocalProductIdOrderByCreatedAtDesc(
                "shop-product-1",
                org.springframework.data.domain.PageRequest.of(0, 10)
        );
        org.assertj.core.api.Assertions.assertThat(events).hasSize(1);
        org.assertj.core.api.Assertions.assertThat(events.getFirst().getOutcome()).isEqualTo("ACCEPTED");
        org.assertj.core.api.Assertions.assertThat(events.getFirst().getAliExpressOrderId()).isEqualTo("SANDBOX-AE-1001");
        verify(addressCacheClient).validate(any());
    }

    @Test
    void rejectsOrderWithoutStableIdempotencyIdentifierBeforeCallingAliExpress() throws Exception {
        mockMvc.perform(post("/bff/aliexpress/orders")
                        .header(HttpHeaders.AUTHORIZATION, AUTHORIZATION)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "shippingAddress": {
                                    "fullName": "Jan Kowalski",
                                    "phoneNumber": "+48123123123",
                                    "email": "jan@example.com",
                                    "countryIsoCode": "PL",
                                    "city": "Kolno",
                                    "addressLine1": "Testowa Boczna 28",
                                    "zipCode": "18-500"
                                  },
                                  "lines": [
                                    {
                                      "localProductId": "shop-product-1",
                                      "quantity": 1
                                    }
                                  ]
                                }
                                """))
                .andExpect(status().isBadRequest());

        verifyNoInteractions(client);
        verifyNoInteractions(addressCacheClient);
        org.assertj.core.api.Assertions.assertThat(idempotencyRepository.count()).isZero();
        org.assertj.core.api.Assertions.assertThat(orderAttemptRepository.count()).isZero();
        org.assertj.core.api.Assertions.assertThat(fulfillmentEventRepository.count()).isZero();
        org.assertj.core.api.Assertions.assertThat(repository.count()).isZero();
    }

    @Test
    void persistsExactAliExpressErrorPayloadWhenUpstreamRejectsOrder() throws Exception {
        when(client.post(eq(AUTHORIZATION), eq("/api/aliexpress/orders"), any(), any()))
                .thenThrow(new AliExpressExchangeUpstreamException(
                        HttpStatus.UNPROCESSABLE_ENTITY,
                        Map.of(
                                "status", "ALIEXPRESS_ADDRESS_NOT_FOUND",
                                "message", "city is not available"
                        ),
                        new RuntimeException("upstream rejected request")
                ));

        mockMvc.perform(post("/bff/aliexpress/orders")
                        .header(HttpHeaders.AUTHORIZATION, AUTHORIZATION)
                        .header("X-Correlation-ID", "checkout_12345678")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "externalOrderId": "order-audit-failure",
                                  "shippingAddress": {
                                    "fullName": "Jan Kowalski",
                                    "phoneNumber": "+48123123123",
                                    "email": "jan@example.com",
                                    "countryIsoCode": "PL",
                                    "city": "Kolno",
                                    "addressLine1": "Testowa Boczna 28",
                                    "zipCode": "18-500"
                                  },
                                  "lines": [
                                    {
                                      "localProductId": "shop-product-1",
                                      "quantity": 1
                                    }
                                  ]
                                }
                                """))
                .andExpect(status().isUnprocessableEntity())
                .andExpect(header().string("X-Correlation-ID", "checkout_12345678"))
                .andExpect(jsonPath("$.status").value("ALIEXPRESS_ADDRESS_NOT_FOUND"))
                .andExpect(jsonPath("$.correlationId").value("checkout_12345678"));

        var attempts = orderAttemptRepository.findAllByExternalOrderIdOrderByStartedAt("order-audit-failure");
        org.assertj.core.api.Assertions.assertThat(attempts).hasSize(1);
        org.assertj.core.api.Assertions.assertThat(attempts.getFirst().getStatus()).isEqualTo("UPSTREAM_FAILED");
        org.assertj.core.api.Assertions.assertThat(attempts.getFirst().getRequestPayload()).contains("Podlaskie");
        org.assertj.core.api.Assertions.assertThat(attempts.getFirst().getErrorPayload())
                .contains("ALIEXPRESS_ADDRESS_NOT_FOUND")
                .contains("upstreamStatus");
        var events = fulfillmentEventRepository.findAllByLocalProductIdOrderByCreatedAtDesc(
                "shop-product-1",
                org.springframework.data.domain.PageRequest.of(0, 10)
        );
        org.assertj.core.api.Assertions.assertThat(events).hasSize(1);
        org.assertj.core.api.Assertions.assertThat(events.getFirst().getOutcome()).isEqualTo("REJECTED");
        org.assertj.core.api.Assertions.assertThat(events.getFirst().getStage()).isEqualTo("ALIEXPRESS_SUBMISSION");
        org.assertj.core.api.Assertions.assertThat(events.getFirst().getHttpStatus()).isEqualTo(422);
        org.assertj.core.api.Assertions.assertThat(events.getFirst().getErrorCode())
                .isEqualTo("ALIEXPRESS_ADDRESS_NOT_FOUND");
        org.assertj.core.api.Assertions.assertThat(events.getFirst().getCorrelationId())
                .isEqualTo("checkout_12345678");
        org.assertj.core.api.Assertions.assertThat(events.getFirst().getDetailsPayload())
                .doesNotContain("Jan Kowalski", "+48123123123", "Testowa Boczna");
    }

    @Test
    void persistsLowAddressConfidenceAndExposesProductEventHistory() throws Exception {
        // An unknown street or building passes; a missing house number still stops the order.
        when(addressCacheClient.validate(any())).thenReturn(new AddressCacheClient.AddressValidationResponse(
                false,
                0.8,
                null,
                java.util.List.of("postal_city:matched", "street:matched", "building:missing"),
                java.util.List.of()
        ));

        mockMvc.perform(post("/bff/aliexpress/orders")
                        .header(HttpHeaders.AUTHORIZATION, AUTHORIZATION)
                        .header("X-Correlation-ID", "checkout_low_confidence")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "externalOrderId": "order-low-confidence",
                                  "shippingAddress": {
                                    "fullName": "Jan Kowalski",
                                    "phoneNumber": "+48123123123",
                                    "countryIsoCode": "PL",
                                    "city": "Kolno",
                                    "addressLine1": "Testowa Boczna",
                                    "zipCode": "18-500"
                                  },
                                  "lines": [{"localProductId": "shop-product-low-confidence", "quantity": 1}]
                                }
                                """))
                .andExpect(status().isUnprocessableEntity())
                .andExpect(jsonPath("$.status").value("ALIEXPRESS_ADDRESS_CONFIDENCE_TOO_LOW"));

        verify(client, times(0)).post(eq(AUTHORIZATION), eq("/api/aliexpress/orders"), any(), any());

        mockMvc.perform(get("/bff/aliexpress/products/shop-product-low-confidence/fulfillment-events")
                        .header(HttpHeaders.AUTHORIZATION, AUTHORIZATION))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.localProductId").value("shop-product-low-confidence"))
                .andExpect(jsonPath("$.events.length()").value(1))
                .andExpect(jsonPath("$.events[0].stage").value("ADDRESS_VALIDATION"))
                .andExpect(jsonPath("$.events[0].outcome").value("REJECTED"))
                .andExpect(jsonPath("$.events[0].httpStatus").value(422))
                .andExpect(jsonPath("$.events[0].errorCode").value("ALIEXPRESS_ADDRESS_CONFIDENCE_TOO_LOW"))
                .andExpect(jsonPath("$.events[0].correlationId").value("checkout_low_confidence"))
                .andExpect(jsonPath("$.events[0].details.confidence").value(0.8))
                .andExpect(jsonPath("$.events[0].details.requiredConfidence").value(0.92))
                .andExpect(jsonPath("$.events[0].details.fullName").doesNotExist())
                .andExpect(jsonPath("$.events[0].details.phoneNumber").doesNotExist())
                .andExpect(jsonPath("$.events[0].details.addressLine1").doesNotExist());
    }

    @Test
    void recordsSuccessfulHttpResponseWithoutOrderIdAsFailedFulfillment() throws Exception {
        when(client.post(eq(AUTHORIZATION), eq("/api/aliexpress/orders"), any(), any()))
                .thenReturn(Map.of("status", "PLACE_ORDER_SUCCESS"));

        String body = """
                {
                  "externalOrderId": "order-missing-id",
                  "shippingAddress": {
                    "fullName": "Jan Kowalski",
                    "phoneNumber": "+48123123123",
                    "countryIsoCode": "PL",
                    "city": "Kolno",
                    "addressLine1": "Testowa Boczna 28",
                    "zipCode": "18-500"
                  },
                  "lines": [{"localProductId": "shop-product-missing-id", "quantity": 1}]
                }
                """;

        mockMvc.perform(post("/bff/aliexpress/orders")
                        .header(HttpHeaders.AUTHORIZATION, AUTHORIZATION)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(body))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("PLACE_ORDER_SUCCESS"));

        mockMvc.perform(post("/bff/aliexpress/orders")
                        .header(HttpHeaders.AUTHORIZATION, AUTHORIZATION)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(body))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("PLACE_ORDER_SUCCESS"));

        var events = fulfillmentEventRepository.findAllByLocalProductIdOrderByCreatedAtDesc(
                "shop-product-missing-id",
                org.springframework.data.domain.PageRequest.of(0, 10)
        );
        org.assertj.core.api.Assertions.assertThat(events).singleElement().satisfies(event -> {
            org.assertj.core.api.Assertions.assertThat(event.getOutcome()).isEqualTo("FAILED");
            org.assertj.core.api.Assertions.assertThat(event.getHttpStatus()).isEqualTo(200);
            org.assertj.core.api.Assertions.assertThat(event.getErrorCode()).isEqualTo("ALIEXPRESS_ORDER_ID_MISSING");
        });
        verify(client, times(1)).post(eq(AUTHORIZATION), eq("/api/aliexpress/orders"), any(), any());
    }

    @Test
    void keepsIdempotencyReservationAfterUpstreamFailure() throws Exception {
        when(client.post(eq(AUTHORIZATION), eq("/api/aliexpress/orders"), any(), any()))
                .thenThrow(new AliExpressExchangeUpstreamException(
                        HttpStatus.BAD_GATEWAY,
                        Map.of("status", "ALIEXPRESS_UPSTREAM_ERROR", "message", "unknown result"),
                        new RuntimeException("upstream result is unknown")
                ));
        String body = """
                {
                  "externalOrderId": "STORE-checkout-unknown-1",
                  "shippingAddress": {
                    "fullName": "Jan Kowalski",
                    "phoneNumber": "+48123123123",
                    "email": "jan@example.com",
                    "countryIsoCode": "PL",
                    "province": "Podlaskie",
                    "city": "Kolno",
                    "addressLine1": "Testowa Boczna 28",
                    "zipCode": "18-500"
                  },
                  "lines": [{"localProductId": "shop-product-1", "quantity": 1}]
                }
                """;

        mockMvc.perform(post("/bff/aliexpress/orders")
                        .header(HttpHeaders.AUTHORIZATION, AUTHORIZATION)
                        .header("Idempotency-Key", "stripe:checkout-unknown-1")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(body))
                .andExpect(status().isBadGateway());

        mockMvc.perform(post("/bff/aliexpress/orders")
                        .header(HttpHeaders.AUTHORIZATION, AUTHORIZATION)
                        .header("Idempotency-Key", "stripe:checkout-unknown-1")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(body))
                .andExpect(status().isConflict());

        verify(client, times(1)).post(eq(AUTHORIZATION), eq("/api/aliexpress/orders"), any(), any());
        var events = fulfillmentEventRepository.findAllByLocalProductIdOrderByCreatedAtDesc(
                "shop-product-1",
                org.springframework.data.domain.PageRequest.of(0, 10)
        );
        org.assertj.core.api.Assertions.assertThat(events).singleElement().satisfies(event -> {
            org.assertj.core.api.Assertions.assertThat(event.getOutcome()).isEqualTo("FAILED");
            org.assertj.core.api.Assertions.assertThat(event.getHttpStatus()).isEqualTo(502);
            org.assertj.core.api.Assertions.assertThat(event.getErrorCode()).isEqualTo("ALIEXPRESS_UPSTREAM_ERROR");
        });
    }

    @Test
    void keepsIdempotencyReservationAfterAmbiguousUnprocessableUpstreamResponse() throws Exception {
        when(client.post(eq(AUTHORIZATION), eq("/api/aliexpress/orders"), any(), any()))
                .thenThrow(new AliExpressExchangeUpstreamException(
                        HttpStatus.UNPROCESSABLE_ENTITY,
                        Map.of("status", "ALIEXPRESS_UPSTREAM_ERROR", "message", "supplier result is unknown"),
                        new RuntimeException("response could have been lost after supplier acceptance")
                ));
        String body = """
                {
                  "externalOrderId": "STORE-checkout-ambiguous-422",
                  "shippingAddress": {
                    "fullName": "Jan Kowalski",
                    "phoneNumber": "+48123123123",
                    "email": "jan@example.com",
                    "countryIsoCode": "PL",
                    "province": "Podlaskie",
                    "city": "Kolno",
                    "addressLine1": "Testowa Boczna 28",
                    "zipCode": "18-500"
                  },
                  "lines": [{"localProductId": "shop-product-1", "quantity": 1}]
                }
                """;

        mockMvc.perform(post("/bff/aliexpress/orders")
                        .header(HttpHeaders.AUTHORIZATION, AUTHORIZATION)
                        .header("Idempotency-Key", "stripe:checkout-ambiguous-422")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(body))
                .andExpect(status().isUnprocessableEntity());

        mockMvc.perform(post("/bff/aliexpress/orders")
                        .header(HttpHeaders.AUTHORIZATION, AUTHORIZATION)
                        .header("Idempotency-Key", "stripe:checkout-ambiguous-422")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(body))
                .andExpect(status().isConflict());

        verify(client, times(1)).post(eq(AUTHORIZATION), eq("/api/aliexpress/orders"), any(), any());
    }

    @Test
    void allowsCorrectionOnlyAfterExchangeProvesThePreviousOrderWasRejected() throws Exception {
        when(client.post(eq(AUTHORIZATION), eq("/api/aliexpress/orders"), any(), any()))
                .thenThrow(new AliExpressExchangeUpstreamException(
                        HttpStatus.UNPROCESSABLE_ENTITY,
                        Map.of(
                                "status", "ALIEXPRESS_ADDRESS_REJECTED",
                                "submissionState", "KNOWN_REJECTED"
                        ),
                        new RuntimeException("address rejected")
                ))
                .thenReturn(Map.of("aliExpressOrderId", "ALI-CORRECTED-1"));
        String body = """
                {
                  "externalOrderId": "STORE-correct-after-known-rejection",
                  "shippingAddress": {
                    "fullName": "Jan Kowalski",
                    "phoneNumber": "+48123123123",
                    "email": "jan@example.com",
                    "countryIsoCode": "PL",
                    "province": "Podlaskie",
                    "city": "Kolno",
                    "addressLine1": "Testowa Boczna 28",
                    "zipCode": "18-500"
                  },
                  "lines": [{"localProductId": "shop-product-1", "quantity": 1}]
                }
                """;

        mockMvc.perform(post("/bff/aliexpress/orders")
                        .header(HttpHeaders.AUTHORIZATION, AUTHORIZATION)
                        .header("Idempotency-Key", "stripe:known-rejection-1")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(body))
                .andExpect(status().isUnprocessableEntity());

        mockMvc.perform(post("/bff/aliexpress/orders")
                        .header(HttpHeaders.AUTHORIZATION, AUTHORIZATION)
                        .header("Idempotency-Key", "stripe:known-rejection-1")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(body.replace(
                                "Testowa Boczna 28",
                                "Testowa Boczna 29"
                        )))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.aliExpressOrderId").value("ALI-CORRECTED-1"));

        verify(client, times(2)).post(eq(AUTHORIZATION), eq("/api/aliexpress/orders"), any(), any());
    }

    @Test
    void retriesAfterCatalogValidationProvesExchangeNeverSubmittedAnOrder() throws Exception {
        when(client.post(eq(AUTHORIZATION), eq("/api/aliexpress/orders"), any(), any()))
                .thenThrow(new AliExpressExchangeUpstreamException(
                        HttpStatus.UNPROCESSABLE_ENTITY,
                        Map.of("status", "PRODUCT_CATALOG_VALIDATION_FAILED"),
                        new RuntimeException("retired catalog rejected product")
                ))
                .thenReturn(Map.of("aliExpressOrderId", "ALI-CATALOG-RECOVERED"));
        String body = """
                {
                  "externalOrderId": "STORE-catalog-recovered",
                  "shippingAddress": {
                    "fullName": "Jan Kowalski",
                    "phoneNumber": "+48123123123",
                    "email": "jan@example.com",
                    "countryIsoCode": "PL",
                    "province": "Podlaskie",
                    "city": "Kolno",
                    "addressLine1": "Testowa Boczna 28",
                    "zipCode": "18-500"
                  },
                  "lines": [{"localProductId": "shop-product-1", "quantity": 1}]
                }
                """;

        mockMvc.perform(post("/bff/aliexpress/orders")
                        .header(HttpHeaders.AUTHORIZATION, AUTHORIZATION)
                        .header("Idempotency-Key", "stripe:catalog-recovered")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(body))
                .andExpect(status().isUnprocessableEntity());
        mockMvc.perform(post("/bff/aliexpress/orders")
                        .header(HttpHeaders.AUTHORIZATION, AUTHORIZATION)
                        .header("Idempotency-Key", "stripe:catalog-recovered")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(body))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.aliExpressOrderId").value("ALI-CATALOG-RECOVERED"));

        verify(client, times(2)).post(eq(AUTHORIZATION), eq("/api/aliexpress/orders"), any(), any());
    }

    @Test
    void recoversAStaleReservationLeftByThePreviousCatalogValidationBug() throws Exception {
        when(client.post(eq(AUTHORIZATION), eq("/api/aliexpress/orders"), any(), any()))
                .thenThrow(new AliExpressExchangeUpstreamException(
                        HttpStatus.UNPROCESSABLE_ENTITY,
                        Map.of("status", "ALIEXPRESS_ADDRESS_NOT_FOUND"),
                        new RuntimeException("rejected")
                ))
                .thenReturn(Map.of("aliExpressOrderId", "ALI-STALE-RECOVERED"));
        String body = """
                {
                  "externalOrderId": "STORE-stale-catalog-reservation",
                  "shippingAddress": {
                    "fullName": "Jan Kowalski",
                    "phoneNumber": "+48123123123",
                    "email": "jan@example.com",
                    "countryIsoCode": "PL",
                    "province": "Podlaskie",
                    "city": "Kolno",
                    "addressLine1": "Testowa Boczna 28",
                    "zipCode": "18-500"
                  },
                  "lines": [{"localProductId": "shop-product-1", "quantity": 1}]
                }
                """;

        mockMvc.perform(post("/bff/aliexpress/orders")
                        .header(HttpHeaders.AUTHORIZATION, AUTHORIZATION)
                        .header("Idempotency-Key", "stripe:stale-catalog-reservation")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(body))
                .andExpect(status().isUnprocessableEntity());
        var attempt = orderAttemptRepository
                .findAllByExternalOrderIdOrderByStartedAt("STORE-stale-catalog-reservation").getFirst();
        attempt.setErrorPayload("""
                {"upstreamStatus":422,"upstreamBody":{"status":"PRODUCT_CATALOG_VALIDATION_FAILED"}}
                """);
        orderAttemptRepository.saveAndFlush(attempt);

        mockMvc.perform(post("/bff/aliexpress/orders")
                        .header(HttpHeaders.AUTHORIZATION, AUTHORIZATION)
                        .header("Idempotency-Key", "stripe:stale-catalog-reservation")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(body))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.aliExpressOrderId").value("ALI-STALE-RECOVERED"));
        verify(client, times(2)).post(eq(AUTHORIZATION), eq("/api/aliexpress/orders"), any(), any());
    }

    @Test
    void preventsUsingDifferentIdempotencyKeysForTheSameExternalOrder() throws Exception {
        when(client.post(eq(AUTHORIZATION), eq("/api/aliexpress/orders"), any(), any()))
                .thenThrow(new AliExpressExchangeUpstreamException(
                        HttpStatus.BAD_GATEWAY,
                        Map.of("status", "ALIEXPRESS_UPSTREAM_ERROR"),
                        new RuntimeException("unknown result")
                ));
        String body = """
                {
                  "externalOrderId": "STORE-one-business-order",
                  "shippingAddress": {
                    "fullName": "Jan Kowalski",
                    "phoneNumber": "+48123123123",
                    "email": "jan@example.com",
                    "countryIsoCode": "PL",
                    "province": "Podlaskie",
                    "city": "Kolno",
                    "addressLine1": "Testowa Boczna 28",
                    "zipCode": "18-500"
                  },
                  "lines": [{"localProductId": "shop-product-1", "quantity": 1}]
                }
                """;

        mockMvc.perform(post("/bff/aliexpress/orders")
                        .header(HttpHeaders.AUTHORIZATION, AUTHORIZATION)
                        .header("Idempotency-Key", "first-key-for-one-order")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(body))
                .andExpect(status().isBadGateway());

        mockMvc.perform(post("/bff/aliexpress/orders")
                        .header(HttpHeaders.AUTHORIZATION, AUTHORIZATION)
                        .header("Idempotency-Key", "second-key-for-one-order")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(body.replace(
                                "Testowa Boczna 28",
                                "Testowa Boczna 29"
                        )))
                .andExpect(status().isConflict());

        verify(client, times(1)).post(eq(AUTHORIZATION), eq("/api/aliexpress/orders"), any(), any());
    }

    @Test
    void reusesAliExpressOrderForRepeatedIdempotencyKey() throws Exception {
        when(client.post(
                eq(AUTHORIZATION),
                eq("/api/aliexpress/orders"),
                any(),
                any()
        )).thenReturn(Map.of("aliExpressOrderId", "SANDBOX-AE-IDEMPOTENT-1"));

        String body = """
                {
                  "shippingAddress": {
                    "fullName": "Jan Kowalski",
                    "phoneNumber": "+48123123123",
                    "email": "jan@example.com",
                    "countryIsoCode": "PL",
                    "province": "Mazowieckie",
                    "city": "Warszawa",
                    "addressLine1": "Prosta 1",
                    "zipCode": "00-001"
                  },
                  "lines": [
                    {
                      "localProductId": "shop-product-1",
                      "quantity": 1
                    }
                  ],
                  "logisticsServiceName": "CAINIAO_STANDARD"
                }
                """;

        mockMvc.perform(post("/bff/aliexpress/orders")
                        .header(HttpHeaders.AUTHORIZATION, AUTHORIZATION)
                        .header("Idempotency-Key", "order-key-1")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(body))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.aliExpressOrderId").value("SANDBOX-AE-IDEMPOTENT-1"));

        mockMvc.perform(post("/bff/aliexpress/orders")
                        .header(HttpHeaders.AUTHORIZATION, AUTHORIZATION)
                        .header("Idempotency-Key", "order-key-1")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(body))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.aliExpressOrderId").value("SANDBOX-AE-IDEMPOTENT-1"));

        verify(client, times(1)).post(
                eq(AUTHORIZATION),
                eq("/api/aliexpress/orders"),
                any(),
                any()
        );
        verify(addressCacheClient, times(1)).validate(any());
        org.assertj.core.api.Assertions.assertThat(repository.findByExternalOrderIdOrderByCreatedAtDesc("order-key-1"))
                .hasSize(1)
                .allSatisfy(order -> org.assertj.core.api.Assertions.assertThat(order.getAliExpressOrderId())
                        .isEqualTo("SANDBOX-AE-IDEMPOTENT-1"));
    }

    @Test
    void allowsOnlyOneUpstreamOrderForConcurrentRequestsWithTheSameIdempotencyKey() throws Exception {
        CountDownLatch upstreamStarted = new CountDownLatch(1);
        CountDownLatch releaseUpstream = new CountDownLatch(1);
        when(client.post(eq(AUTHORIZATION), eq("/api/aliexpress/orders"), any(), any()))
                .thenAnswer(invocation -> {
                    upstreamStarted.countDown();
                    if (!releaseUpstream.await(5, TimeUnit.SECONDS)) {
                        throw new IllegalStateException("Timed out waiting to finish concurrent idempotency test");
                    }
                    return Map.of("aliExpressOrderId", "SANDBOX-AE-CONCURRENT-1");
                });
        String body = """
                {
                  "externalOrderId": "STORE-concurrent-1",
                  "shippingAddress": {
                    "fullName": "Jan Kowalski",
                    "phoneNumber": "+48123123123",
                    "email": "jan@example.com",
                    "countryIsoCode": "PL",
                    "province": "Podlaskie",
                    "city": "Kolno",
                    "addressLine1": "Testowa Boczna 28",
                    "zipCode": "18-500"
                  },
                  "lines": [{"localProductId": "shop-product-1", "quantity": 1}]
                }
                """;

        CompletableFuture<Integer> firstRequest = CompletableFuture.supplyAsync(() -> {
            try {
                return mockMvc.perform(post("/bff/aliexpress/orders")
                                .header(HttpHeaders.AUTHORIZATION, AUTHORIZATION)
                                .header("Idempotency-Key", "order-concurrent-key-1")
                                .contentType(MediaType.APPLICATION_JSON)
                                .content(body))
                        .andReturn()
                        .getResponse()
                        .getStatus();
            } catch (Exception exception) {
                throw new IllegalStateException(exception);
            }
        });

        org.assertj.core.api.Assertions.assertThat(upstreamStarted.await(5, TimeUnit.SECONDS)).isTrue();
        try {
            mockMvc.perform(post("/bff/aliexpress/orders")
                            .header(HttpHeaders.AUTHORIZATION, AUTHORIZATION)
                            .header("Idempotency-Key", "order-concurrent-key-1")
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(body))
                    .andExpect(status().isConflict());
        } finally {
            releaseUpstream.countDown();
        }

        org.assertj.core.api.Assertions.assertThat(firstRequest.get(5, TimeUnit.SECONDS)).isEqualTo(200);
        verify(client, times(1)).post(eq(AUTHORIZATION), eq("/api/aliexpress/orders"), any(), any());
    }

    @Test
    void recoversIncompleteIdempotencyRecordFromSuccessfulUpstreamAttempt() throws Exception {
        when(client.post(eq(AUTHORIZATION), eq("/api/aliexpress/orders"), any(), any()))
                .thenReturn(Map.of("aliExpressOrderId", "SANDBOX-AE-RECOVERED-1"));
        String body = """
                {
                  "externalOrderId": "STORE-recovery-1",
                  "shippingAddress": {
                    "fullName": "Jan Kowalski",
                    "phoneNumber": "+48123123123",
                    "email": "jan@example.com",
                    "countryIsoCode": "PL",
                    "province": "Podlaskie",
                    "city": "Kolno",
                    "addressLine1": "Testowa Boczna 28",
                    "zipCode": "18-500"
                  },
                  "lines": [{"localProductId": "shop-product-1", "quantity": 1}]
                }
                """;

        mockMvc.perform(post("/bff/aliexpress/orders")
                        .header(HttpHeaders.AUTHORIZATION, AUTHORIZATION)
                        .header("Idempotency-Key", "order-recovery-key-1")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(body))
                .andExpect(status().isOk());

        AliExpressOrderIdempotencyEntity interrupted = idempotencyRepository
                .findById("order-recovery-key-1")
                .orElseThrow();
        interrupted.setRawResponse(null);
        interrupted.setAliExpressOrderId(null);
        idempotencyRepository.saveAndFlush(interrupted);

        mockMvc.perform(post("/bff/aliexpress/orders")
                        .header(HttpHeaders.AUTHORIZATION, AUTHORIZATION)
                        .header("Idempotency-Key", "order-recovery-key-1")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(body))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.aliExpressOrderId").value("SANDBOX-AE-RECOVERED-1"));

        verify(client, times(1)).post(eq(AUTHORIZATION), eq("/api/aliexpress/orders"), any(), any());
        org.assertj.core.api.Assertions.assertThat(idempotencyRepository
                        .findById("order-recovery-key-1")
                        .orElseThrow()
                        .getRawResponse())
                .contains("SANDBOX-AE-RECOVERED-1");
    }

    @Test
    void rejectsOrderWhenPolishShippingAddressIsNotValidatedByCache() throws Exception {
        when(addressCacheClient.validate(any())).thenReturn(new AddressCacheClient.AddressValidationResponse(
                false,
                0.8,
                null,
                java.util.List.of("postal_city:matched", "street:matched", "building:missing"),
                java.util.List.of()
        ));

        mockMvc.perform(post("/bff/aliexpress/orders")
                        .header(HttpHeaders.AUTHORIZATION, AUTHORIZATION)
                        .header("Idempotency-Key", "order-invalid-address-key-1")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "shippingAddress": {
                                    "fullName": "Jan Kowalski",
                                    "phoneNumber": "+48123123123",
                                    "email": "jan@example.com",
                                    "countryIsoCode": "PL",
                                    "province": "Podlaskie",
                                    "city": "Kolno",
                                    "addressLine1": "Testowa Boczna",
                                    "zipCode": "18-500"
                                  },
                                  "lines": [
                                    {
                                      "localProductId": "shop-product-1",
                                      "quantity": 1
                                    }
                                  ]
                                }
                                """))
                .andExpect(status().isUnprocessableEntity())
                .andExpect(jsonPath("$.status").value("ALIEXPRESS_ADDRESS_CONFIDENCE_TOO_LOW"))
                .andExpect(jsonPath("$.field").value("shippingAddress"))
                .andExpect(jsonPath("$.confidence").value(0.8))
                .andExpect(jsonPath("$.checks[0]").value("building:missing"))
                .andExpect(jsonPath("$.requiredConfidence").value(0.92))
                .andExpect(jsonPath("$.fields.length()").value(6))
                .andExpect(jsonPath("$.retryable").value(true));

        verify(addressCacheClient).validate(any());
        verify(client, times(0)).post(
                eq(AUTHORIZATION),
                eq("/api/aliexpress/orders"),
                any(),
                any()
        );
    }

    @Test
    void returnsAddressSuggestionsFromCacheBff() throws Exception {
        mockMvc.perform(get("/bff/address-cache/cities")
                        .header(HttpHeaders.AUTHORIZATION, AUTHORIZATION)
                        .param("query", "Kol"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[0].locality").value("Kolno"))
                .andExpect(jsonPath("$[0].postalCodes[0]").value("18-500"));

        mockMvc.perform(get("/bff/address-cache/streets")
                        .header(HttpHeaders.AUTHORIZATION, AUTHORIZATION)
                        .param("locality", "Kolno")
                        .param("query", "Woj"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[0].street").value("Testowa Boczna"));

        mockMvc.perform(get("/bff/address-cache/postal-places")
                        .header(HttpHeaders.AUTHORIZATION, AUTHORIZATION)
                        .param("postalCode", "18-500"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[0].locality").value("Kolno"))
                .andExpect(jsonPath("$[0].voivodeship").value("PODLASKIE"));

        mockMvc.perform(get("/bff/address-cache/postal-codes")
                        .header(HttpHeaders.AUTHORIZATION, AUTHORIZATION)
                        .param("locality", "Kolno")
                        .param("street", "Testowa Boczna")
                        .param("buildingNumber", "28"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.unique").value(true))
                .andExpect(jsonPath("$.postalCode").value("18-500"));
    }

    @Test
    void trackingUsesPersistedAddressAndDoesNotAcceptCountryOverrideFromCaller() throws Exception {
        for (String country : java.util.List.of("PL", "DE")) {
            String orderId = "saved-order-" + country;
            saveTrackingOrder(orderId, country);
            when(client.get(eq(AUTHORIZATION), eq("/api/aliexpress/orders/" + orderId + "/tracking?countryIsoCode=" + country), any()))
                    .thenReturn(Map.of("trackingNumber", "LP-FIXTURE", "statusDescription", "IN_TRANSIT"));
            mockMvc.perform(get("/bff/aliexpress/orders/" + orderId + "/tracking")
                            .param("countryIsoCode", "US")
                            .header(HttpHeaders.AUTHORIZATION, AUTHORIZATION))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.statusDescription").value("IN_TRANSIT"));
            verify(client).get(eq(AUTHORIZATION), eq("/api/aliexpress/orders/" + orderId + "/tracking?countryIsoCode=" + country), any());
        }
    }

    @Test
    void trackingKeepsLegacyRequestWhenNoAddressIsStored() throws Exception {
        when(client.get(eq(AUTHORIZATION), eq("/api/aliexpress/orders/legacy-order/tracking"), any()))
                .thenReturn(Map.of("trackingNumber", "LP-LEGACY"));
        mockMvc.perform(get("/bff/aliexpress/orders/legacy-order/tracking")
                        .header(HttpHeaders.AUTHORIZATION, AUTHORIZATION))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.trackingNumber").value("LP-LEGACY"));
    }

    @Test
    void trackingRejectsInvalidPersistedCountryBeforeCallingExchange() throws Exception {
        saveTrackingOrder("invalid-country", "XX");
        mockMvc.perform(get("/bff/aliexpress/orders/invalid-country/tracking")
                        .header(HttpHeaders.AUTHORIZATION, AUTHORIZATION))
                .andExpect(status().isConflict());
        verifyNoInteractions(client);
    }

    @Test
    void trackingRejectsConflictingPersistedDestinations() throws Exception {
        saveTrackingOrder("conflicting-country", "PL");
        saveTrackingOrder("conflicting-country", "DE");
        mockMvc.perform(get("/bff/aliexpress/orders/conflicting-country/tracking")
                        .header(HttpHeaders.AUTHORIZATION, AUTHORIZATION))
                .andExpect(status().isConflict());
        verifyNoInteractions(client);
    }

    private void saveTrackingOrder(String orderId, String country) {
        AliExpressOrderEntity order = new AliExpressOrderEntity();
        order.setId(UUID.randomUUID());
        order.setAliExpressOrderId(orderId);
        order.setLocalProductId("tracking-fixture-product");
        order.setQuantity(1);
        order.setShippingCountryIsoCode(country);
        order.setShippingFullName("Tracking Fixture");
        order.setShippingPhoneNumber("+48000000000");
        order.setShippingCity("Fixture city");
        order.setShippingAddressLine1("Fixture 1");
        order.setShippingZipCode("00-000");
        order.setCreatedAt(Instant.now());
        order.setUpdatedAt(Instant.now());
        repository.save(order);
    }

    @Test
    void returnsProductOrdersWithCachedAliExpressStatusAndTrackingShape() throws Exception {
        AliExpressOrderEntity entity = new AliExpressOrderEntity();
        entity.setId(UUID.randomUUID());
        entity.setAliExpressOrderId("SANDBOX-AE-1001");
        entity.setExternalOrderId("store-order-1");
        entity.setLocalProductId("shop-product-1");
        entity.setQuantity(1);
        entity.setStatus("PLACE_ORDER_SUCCESS");
        entity.setStatusUpdatedAt(Instant.parse("2026-06-29T10:00:00Z"));
        entity.setShippingFullName("Jan Kowalski");
        entity.setShippingPhoneNumber("+48123123123");
        entity.setShippingCountryIsoCode("PL");
        entity.setShippingProvince("Mazowieckie");
        entity.setShippingCity("Warszawa");
        entity.setShippingAddressLine1("Prosta 1");
        entity.setShippingAddressLine2("");
        entity.setShippingZipCode("00-001");
        entity.setLogisticsServiceName("CAINIAO_STANDARD");
        entity.setCreatedAt(Instant.parse("2026-06-29T09:00:00Z"));
        entity.setUpdatedAt(Instant.parse("2026-06-29T09:00:00Z"));
        entity.setTotalAmountValue(new BigDecimal("12.34"));
        entity.setTotalAmountCurrency("USD");
        repository.save(entity);

        when(client.get(eq(AUTHORIZATION), eq("/api/aliexpress/orders/SANDBOX-AE-1001/status"), any()))
                .thenReturn(Map.of("status", "WAIT_SELLER_SEND_GOODS"));
        when(client.get(eq(AUTHORIZATION), eq("/api/aliexpress/orders/SANDBOX-AE-1001/tracking?countryIsoCode=PL"), any()))
                .thenReturn(Map.of(
                        "trackingNumber", "LP00123456789",
                        "statusDescription", "In transit"
                ));

        mockMvc.perform(get("/bff/aliexpress/products/shop-product-1/orders")
                        .header(HttpHeaders.AUTHORIZATION, AUTHORIZATION))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.localProductId").value("shop-product-1"))
                .andExpect(jsonPath("$.orders[0].aliExpressOrderId").value("SANDBOX-AE-1001"))
                .andExpect(jsonPath("$.orders[0].externalOrderId").value("store-order-1"))
                .andExpect(jsonPath("$.orders[0].localProductId").value("shop-product-1"))
                .andExpect(jsonPath("$.orders[0].quantity").value(1))
                .andExpect(jsonPath("$.orders[0].status").value("WAIT_SELLER_SEND_GOODS"))
                .andExpect(jsonPath("$.orders[0].tracking.trackingNumber").value("LP00123456789"))
                .andExpect(jsonPath("$.orders[0].tracking.statusDescription").value("In transit"))
                .andExpect(jsonPath("$.orders[0].shippingAddress.fullName").value("Jan Kowalski"))
                .andExpect(jsonPath("$.orders[0].shippingAddress.countryIsoCode").value("PL"))
                .andExpect(jsonPath("$.orders[0].shippingAddress.zipCode").value("00-001"))
                .andExpect(jsonPath("$.orders[0].logisticsServiceName").value("CAINIAO_STANDARD"))
                .andExpect(jsonPath("$.orders[0].createdAt").value("2026-06-29T09:00:00Z"))
                .andExpect(jsonPath("$.orders[0].totalAmount.value").value(12.34))
                .andExpect(jsonPath("$.orders[0].totalAmount.currency").value("USD"));
    }

    @Test
    void acceptsAdditionalAliExpressBearerTokenForProductSourcing() throws Exception {
        when(client.get(eq(ALIEXPRESS_STORE_AUTHORIZATION), eq("/api/aliexpress/product-sourcing/shop-product-1"), any()))
                .thenReturn(Map.of(
                        "localProductId", "shop-product-1",
                        "sources", java.util.List.of(Map.of(
                                "sourceId", 8,
                                "type", "PRIMARY",
                                "priority", 1,
                                "aliExpressProductId", "100500123",
                                "aliExpressSkuId", "12000000000000001",
                                "enabled", true
                        ))
                ));

        mockMvc.perform(get("/bff/aliexpress/product-sourcing/shop-product-1")
                        .header(HttpHeaders.AUTHORIZATION, ALIEXPRESS_STORE_AUTHORIZATION))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.localProductId").value("shop-product-1"))
                .andExpect(jsonPath("$.sources[0].sourceId").value(8));

        verify(client).get(
                eq(ALIEXPRESS_STORE_AUTHORIZATION),
                eq("/api/aliexpress/product-sourcing/shop-product-1"),
                any()
        );
    }

    @Test
    void appendsProductMappingAsBackupWhenProductAlreadyHasPrimarySource() throws Exception {
        when(client.post(eq(AUTHORIZATION), eq("/api/aliexpress/product-sources/validate"), any(), any()))
                .thenReturn(Map.of("status", "VALID"));
        when(client.get(eq(AUTHORIZATION), eq("/api/aliexpress/product-sourcing/shop-product-1"), any()))
                .thenReturn(Map.of(
                        "localProductId", "shop-product-1",
                        "sources", java.util.List.of(Map.of(
                                "sourceId", 7,
                                "type", "PRIMARY",
                                "priority", 1,
                                "aliExpressProductId", "100500111",
                                "aliExpressSkuId", "200300111",
                                "enabled", true
                        ))
                ));
        when(client.post(eq(AUTHORIZATION), eq("/api/aliexpress/product-sourcing/shop-product-1/sources"), any(), any()))
                .thenReturn(Map.of(
                        "sourceId", 8,
                        "type", "BACKUP",
                        "priority", 2,
                        "aliExpressProductId", "100500123",
                        "aliExpressSkuId", "200300456",
                        "enabled", true
                ));

        mockMvc.perform(post("/bff/aliexpress/product-mappings")
                        .header(HttpHeaders.AUTHORIZATION, AUTHORIZATION)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "localProductId": "shop-product-1",
                                  "aliExpressProductId": "https://www.aliexpress.com/item/100500123.html",
                                  "aliExpressSkuId": "200300456"
                                }
                                """))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.localProductId").value("shop-product-1"))
                .andExpect(jsonPath("$.sourceId").value(8))
                .andExpect(jsonPath("$.type").value("BACKUP"))
                .andExpect(jsonPath("$.priority").value(2));

        ArgumentCaptor<Map<String, Object>> validationCaptor = ArgumentCaptor.captor();
        verify(client).post(eq(AUTHORIZATION), eq("/api/aliexpress/product-sources/validate"), validationCaptor.capture(), any());
        org.assertj.core.api.Assertions.assertThat(validationCaptor.getValue())
                .containsEntry("aliExpressProductId", "100500123")
                .containsEntry("aliExpressSkuId", "200300456");
    }

    @Test
    void refreshesAndReadsAliExpressShippingOptionsThroughBff() throws Exception {
        when(client.post(
                eq(AUTHORIZATION),
                eq("/api/aliexpress/product-sourcing/shop-product-1/sources/8/shipping-options"),
                any(),
                any()
        )).thenReturn(Map.of(
                "sourceId", 8,
                "localProductId", "shop-product-1",
                "aliExpressProductId", "100500123",
                "aliExpressSkuId", "200300456",
                "countryIsoCode", "PL",
                "quantity", 1,
                "refreshedAt", "2026-07-01T10:00:00Z",
                "options", java.util.List.of(Map.of(
                        "serviceName", "CAINIAO_STANDARD",
                        "estimatedDeliveryTime", "8-14day",
                        "freightAmount", 2.49,
                        "freightCurrency", "USD"
                ))
        ));
        when(client.get(
                eq(AUTHORIZATION),
                eq("/api/aliexpress/product-sourcing/shop-product-1/sources/8/shipping-options?countryIsoCode=PL&quantity=1"),
                any()
        )).thenReturn(Map.of(
                "sourceId", 8,
                "localProductId", "shop-product-1",
                "countryIsoCode", "PL",
                "quantity", 1,
                "options", java.util.List.of(Map.of("serviceName", "CAINIAO_STANDARD"))
        ));

        mockMvc.perform(post("/bff/aliexpress/product-sourcing/shop-product-1/sources/8/shipping-options")
                        .header(HttpHeaders.AUTHORIZATION, AUTHORIZATION)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "countryIsoCode": "PL",
                                  "quantity": 1
                                }
                                """))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.sourceId").value(8))
                .andExpect(jsonPath("$.countryIsoCode").value("PL"))
                .andExpect(jsonPath("$.options[0].serviceName").value("CAINIAO_STANDARD"));

        ArgumentCaptor<Map<String, Object>> payloadCaptor = ArgumentCaptor.captor();
        verify(client).post(
                eq(AUTHORIZATION),
                eq("/api/aliexpress/product-sourcing/shop-product-1/sources/8/shipping-options"),
                payloadCaptor.capture(),
                any()
        );
        org.assertj.core.api.Assertions.assertThat(payloadCaptor.getValue())
                .containsEntry("countryIsoCode", "PL")
                .containsEntry("quantity", 1);

        mockMvc.perform(get("/bff/aliexpress/product-sourcing/shop-product-1/sources/8/shipping-options")
                        .header(HttpHeaders.AUTHORIZATION, AUTHORIZATION)
                        .param("countryIsoCode", "PL")
                        .param("quantity", "1"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.options[0].serviceName").value("CAINIAO_STANDARD"));
    }

    @Test
    void patchesProductMappingBySourceId() throws Exception {
        when(client.get(eq(AUTHORIZATION), eq("/api/aliexpress/product-sourcing"), any()))
                .thenReturn(java.util.List.of(strategyWithPrimaryAndBackup()));
        when(client.patch(eq(AUTHORIZATION), eq("/api/aliexpress/product-sourcing/shop-product-1/sources/8"), any(), any()))
                .thenReturn(Map.of(
                        "sourceId", 8,
                        "type", "BACKUP",
                        "priority", 2,
                        "aliExpressProductId", "100500123",
                        "aliExpressSkuId", "200300456",
                        "logisticsServiceName", "CAINIAO_STANDARD",
                        "enabled", false
                ));
        when(client.post(eq(AUTHORIZATION), eq("/api/aliexpress/product-sourcing/shop-product-1/sources/reorder"), any(), any()))
                .thenReturn(Map.of(
                        "localProductId", "shop-product-1",
                        "sources", java.util.List.of(
                                Map.of(
                                        "sourceId", 8,
                                        "type", "BACKUP",
                                        "priority", 1,
                                        "aliExpressProductId", "100500123",
                                        "aliExpressSkuId", "200300456",
                                        "logisticsServiceName", "CAINIAO_STANDARD",
                                        "enabled", false
                                ),
                                Map.of(
                                        "sourceId", 7,
                                        "type", "PRIMARY",
                                        "priority", 2,
                                        "aliExpressProductId", "100500111",
                                        "aliExpressSkuId", "200300111",
                                        "enabled", true
                                )
                        )
                ));

        mockMvc.perform(patch("/bff/aliexpress/product-mappings/8")
                        .header(HttpHeaders.AUTHORIZATION, AUTHORIZATION)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "priority": 1,
                                  "enabled": false,
                                  "logisticsServiceName": "CAINIAO_STANDARD"
                                }
                                """))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.localProductId").value("shop-product-1"))
                .andExpect(jsonPath("$.sourceId").value(8))
                .andExpect(jsonPath("$.priority").value(1))
                .andExpect(jsonPath("$.enabled").value(false));
    }

    @Test
    void deletesPrimaryProductMappingByPromotingFirstBackup() throws Exception {
        when(client.get(eq(AUTHORIZATION), eq("/api/aliexpress/product-sourcing"), any()))
                .thenReturn(java.util.List.of(strategyWithPrimaryAndBackup()));
        when(client.put(eq(AUTHORIZATION), eq("/api/aliexpress/product-sourcing/shop-product-1"), any(), any()))
                .thenReturn(Map.of(
                        "localProductId", "shop-product-1",
                        "sources", java.util.List.of(Map.of(
                                "sourceId", 9,
                                "type", "PRIMARY",
                                "priority", 1,
                                "aliExpressProductId", "100500123",
                                "aliExpressSkuId", "200300456",
                                "enabled", true
                        ))
                ));

        mockMvc.perform(delete("/bff/aliexpress/product-mappings/7")
                        .header(HttpHeaders.AUTHORIZATION, AUTHORIZATION))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("DELETED"))
                .andExpect(jsonPath("$.localProductId").value("shop-product-1"))
                .andExpect(jsonPath("$.primaryPromoted").value(true));

        ArgumentCaptor<Map<String, Object>> payloadCaptor = ArgumentCaptor.captor();
        verify(client).put(eq(AUTHORIZATION), eq("/api/aliexpress/product-sourcing/shop-product-1"), payloadCaptor.capture(), any());
        java.util.List<Map<String, Object>> sources = (java.util.List<Map<String, Object>>) payloadCaptor.getValue().get("sources");
        org.assertj.core.api.Assertions.assertThat(sources.getFirst())
                .containsEntry("type", "PRIMARY")
                .containsEntry("priority", 1);
    }

    @Test
    void extractsAliExpressProductIdAndReturnsVariantsFromLookupUrl() throws Exception {
        when(client.get(
                eq(AUTHORIZATION),
                eq("/api/aliexpress/products/100500123/variants"),
                any()
        )).thenReturn(Map.of(
                "aliExpressProductId", "100500123",
                "variants", java.util.List.of(Map.of(
                        "skuId", "12000000000000001",
                        "skuAttr", "14:200002130",
                        "label", "Black 1Pcs",
                        "stock", 3,
                        "saleable", true
                ))
        ));

        mockMvc.perform(get("/bff/aliexpress/lookup")
                        .header(HttpHeaders.AUTHORIZATION, AUTHORIZATION)
                        .param("url", "https://www.aliexpress.com/item/100500123.html"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.aliExpressProductId").value("100500123"))
                .andExpect(jsonPath("$.defaultSkuId").value("12000000000000001"))
                .andExpect(jsonPath("$.variants[0].skuId").value("12000000000000001"))
                .andExpect(jsonPath("$.variants[0].skuAttr").value("14:200002130"))
                .andExpect(jsonPath("$.variants[0].label").value("Black 1Pcs"))
                .andExpect(jsonPath("$.variants[0].stock").value(3));
    }

    @Test
    void proxiesAliExpressAddressDictionary() throws Exception {
        when(client.get(
                eq(AUTHORIZATION),
                eq("/api/aliexpress/addresses/provinces?countryIsoCode=PL"),
                any()
        )).thenReturn(Map.of(
                "countryIsoCode", "PL",
                "nodes", java.util.List.of(Map.of("id", "222", "name", "Pomorskie"))
        ));
        when(client.get(
                eq(AUTHORIZATION),
                eq("/api/aliexpress/addresses/cities?countryIsoCode=PL&provinceId=222"),
                any()
        )).thenReturn(Map.of(
                "countryIsoCode", "PL",
                "provinceId", "222",
                "nodes", java.util.List.of(Map.of("id", "333", "name", "Gdansk"))
        ));

        mockMvc.perform(get("/bff/aliexpress/addresses/provinces")
                        .header(HttpHeaders.AUTHORIZATION, AUTHORIZATION)
                        .param("countryIsoCode", "PL"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.nodes[0].name").value("Pomorskie"));

        mockMvc.perform(get("/bff/aliexpress/addresses/cities")
                        .header(HttpHeaders.AUTHORIZATION, AUTHORIZATION)
                        .param("countryIsoCode", "PL")
                        .param("provinceId", "222"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.nodes[0].name").value("Gdansk"));
    }

    @Test
    void rejectsInvalidAliExpressOrderPayloadBeforeCallingExchange() throws Exception {
        mockMvc.perform(post("/bff/aliexpress/orders")
                        .header(HttpHeaders.AUTHORIZATION, AUTHORIZATION)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "shippingAddress": {
                                    "fullName": "Jan Kowalski",
                                    "phoneNumber": "abc",
                                    "email": "not-an-email",
                                    "countryIsoCode": "pl",
                                    "city": "",
                                    "addressLine1": "Prosta 1",
                                    "zipCode": "00-001"
                                  },
                                  "lines": [
                                    {
                                      "localProductId": "shop-product-1",
                                      "quantity": 0
                                    }
                                  ]
                                }
                                """))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.status").value("INVALID_REQUEST"))
                .andExpect(jsonPath("$.fields").isArray());
    }

    private Map<String, Object> strategyWithPrimaryAndBackup() {
        return Map.of(
                "localProductId", "shop-product-1",
                "sources", java.util.List.of(
                        Map.of(
                                "sourceId", 7,
                                "type", "PRIMARY",
                                "priority", 1,
                                "aliExpressProductId", "100500111",
                                "aliExpressSkuId", "200300111",
                                "enabled", true
                        ),
                        Map.of(
                                "sourceId", 8,
                                "type", "BACKUP",
                                "priority", 2,
                                "aliExpressProductId", "100500123",
                                "aliExpressSkuId", "200300456",
                                "enabled", true
                        )
                )
        );
    }
}
