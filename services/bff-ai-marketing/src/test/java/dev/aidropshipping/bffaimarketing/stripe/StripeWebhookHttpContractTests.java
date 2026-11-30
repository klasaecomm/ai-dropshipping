package dev.aidropshipping.bffaimarketing.stripe;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.HexFormat;
import java.util.Map;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.core.ParameterizedTypeReference;
import org.springframework.http.MediaType;
import org.springframework.http.HttpStatus;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import dev.aidropshipping.bffaimarketing.aliexpress.AliExpressExchangeClient;
import dev.aidropshipping.bffaimarketing.aliexpress.AliExpressExchangeUpstreamException;

@SpringBootTest(properties = {
        "app.security.mock-token.enabled=true",
        "app.security.mock-token.token=test-token",
        "app.stripe.webhook.secret=whsec_test",
        "app.stripe.webhook.fulfillment-enabled=true",
        "app.address-cache.enabled=false"
})
@AutoConfigureMockMvc
class StripeWebhookHttpContractTests {

    @Autowired
    private MockMvc mockMvc;

    @Autowired
    private StripeWebhookEventRepository eventRepository;

    @Autowired
    private StripePaymentRepository paymentRepository;

    @Autowired
    private StripeFulfillmentJobRepository fulfillmentJobRepository;

    @Autowired
    private StripeFulfillmentAttemptRepository fulfillmentAttemptRepository;

    @MockitoBean
    private AliExpressExchangeClient aliExpressClient;

    @BeforeEach
    void clean() {
        fulfillmentAttemptRepository.deleteAll();
        fulfillmentJobRepository.deleteAll();
        paymentRepository.deleteAll();
        eventRepository.deleteAll();
    }

    @Test
    void handlesPaidCheckoutSessionAndPlacesAliExpressOrderOnce() throws Exception {
        when(aliExpressClient.post(eq("Bearer stripe-webhook"), eq("/api/aliexpress/orders"), any(), any()))
                .thenReturn(Map.of("aliExpressOrderId", "AE-1001", "status", "WAIT_SELLER_SEND_GOODS"));
        String payload = checkoutCompletedPayload("evt_checkout_paid_1", "cs_test_1", "store-order-1");

        mockMvc.perform(post("/bff/stripe/webhook")
                        .contentType(MediaType.APPLICATION_JSON)
                        .header("Stripe-Signature", signature(payload))
                        .content(payload))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("PROCESSED"))
                .andExpect(jsonPath("$.aliExpressOrderId").value("AE-1001"));

        mockMvc.perform(post("/bff/stripe/webhook")
                        .contentType(MediaType.APPLICATION_JSON)
                        .header("Stripe-Signature", signature(payload))
                        .content(payload))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.duplicate").value(true))
                .andExpect(jsonPath("$.stripeSessionId").value("cs_test_1"))
                .andExpect(jsonPath("$.storeOrderId").value("store-order-1"))
                .andExpect(jsonPath("$.aliExpressOrderId").value("AE-1001"));

        @SuppressWarnings("unchecked")
        ArgumentCaptor<Map<String, Object>> payloadCaptor = ArgumentCaptor.forClass(Map.class);
        verify(aliExpressClient, times(1)).post(
                eq("Bearer stripe-webhook"),
                eq("/api/aliexpress/orders"),
                payloadCaptor.capture(),
                any(ParameterizedTypeReference.class)
        );
        Map<String, Object> aliExpressPayload = payloadCaptor.getValue();
        org.assertj.core.api.Assertions.assertThat(aliExpressPayload)
                .containsEntry("externalOrderId", "STORE-store-order-1");
        org.assertj.core.api.Assertions.assertThat(aliExpressPayload.get("lines").toString())
                .contains("shop-product-1")
                .contains("ALLOW_BACKUP");
        StripePaymentEntity payment = paymentRepository.findByStripeSessionId("cs_test_1").orElseThrow();
        org.assertj.core.api.Assertions.assertThat(payment.getLocalProductId()).isEqualTo("shop-product-1");
        org.assertj.core.api.Assertions.assertThat(payment.getAmountTotal()).isEqualTo(1234L);
        org.assertj.core.api.Assertions.assertThat(payment.getCurrency()).isEqualTo("pln");
        org.assertj.core.api.Assertions.assertThat(payment.getSuccessReason())
                .isEqualTo("checkout.session.completed payment_status=paid");
        StripeWebhookEventEntity event = eventRepository.findById("evt_checkout_paid_1").orElseThrow();
        org.assertj.core.api.Assertions.assertThat(event.getRawPayload()).contains("cs_test_1");
        StripeFulfillmentJobEntity job = fulfillmentJobRepository.findByStripeSessionId("cs_test_1").orElseThrow();
        org.assertj.core.api.Assertions.assertThat(job.getRequestPayload()).contains("shop-product-1");
        org.assertj.core.api.Assertions.assertThat(job.getResponsePayload()).contains("AE-1001");
        org.assertj.core.api.Assertions.assertThat(payment.getRawSession()).contains("pi_test_123");
        var attempts = fulfillmentAttemptRepository.findAllByFulfillmentJobIdOrderByAttemptNumber(job.getId());
        org.assertj.core.api.Assertions.assertThat(attempts).hasSize(1);
        org.assertj.core.api.Assertions.assertThat(attempts.getFirst().getStatus()).isEqualTo("SUCCEEDED");
        org.assertj.core.api.Assertions.assertThat(attempts.getFirst().getRequestPayload()).contains("shop-product-1");
        org.assertj.core.api.Assertions.assertThat(attempts.getFirst().getResponsePayload()).contains("AE-1001");
        org.assertj.core.api.Assertions.assertThat(attempts.getFirst().getErrorPayload()).isNull();
    }

    @Test
    void persistsFailedPayloadAndKeepsAttemptHistoryAcrossRetry() throws Exception {
        AliExpressExchangeUpstreamException upstreamFailure = new AliExpressExchangeUpstreamException(
                HttpStatus.UNPROCESSABLE_ENTITY,
                Map.of(
                        "status", "ALIEXPRESS_ADDRESS_NOT_FOUND",
                        "message", "province is required",
                        "submissionState", "KNOWN_REJECTED"
                ),
                new RuntimeException("upstream rejected request")
        );
        when(aliExpressClient.post(eq("Bearer stripe-webhook"), eq("/api/aliexpress/orders"), any(), any()))
                .thenThrow(upstreamFailure)
                .thenReturn(Map.of("aliExpressOrderId", "AE-RETRY-1", "status", "WAIT_SELLER_SEND_GOODS"));
        String payload = checkoutCompletedPayload("evt_checkout_retry_1", "cs_test_retry_1", "store-order-retry-1");

        mockMvc.perform(post("/bff/stripe/webhook")
                        .contentType(MediaType.APPLICATION_JSON)
                        .header("Stripe-Signature", signature(payload))
                        .content(payload))
                .andExpect(status().isBadGateway())
                .andExpect(jsonPath("$.status").value("ALIEXPRESS_FULFILLMENT_FAILED"))
                .andExpect(jsonPath("$.upstreamStatus").value(422));

        StripeWebhookEventEntity failedEvent = eventRepository.findById("evt_checkout_retry_1").orElseThrow();
        org.assertj.core.api.Assertions.assertThat(failedEvent.getStatus()).isEqualTo("FAILED");
        org.assertj.core.api.Assertions.assertThat(failedEvent.getRawPayload()).contains("cs_test_retry_1");
        StripeFulfillmentJobEntity failedJob = fulfillmentJobRepository
                .findByStripeSessionId("cs_test_retry_1")
                .orElseThrow();
        org.assertj.core.api.Assertions.assertThat(failedJob.getStatus()).isEqualTo("FAILED");
        org.assertj.core.api.Assertions.assertThat(failedJob.getRequestPayload()).contains("store-order-retry-1");
        org.assertj.core.api.Assertions.assertThat(failedJob.getResponsePayload())
                .contains("ALIEXPRESS_ADDRESS_NOT_FOUND")
                .contains("upstreamStatus");
        var failedAttempts = fulfillmentAttemptRepository
                .findAllByFulfillmentJobIdOrderByAttemptNumber(failedJob.getId());
        org.assertj.core.api.Assertions.assertThat(failedAttempts).hasSize(1);
        org.assertj.core.api.Assertions.assertThat(failedAttempts.getFirst().getStatus()).isEqualTo("FAILED");
        org.assertj.core.api.Assertions.assertThat(failedAttempts.getFirst().getErrorPayload())
                .contains("ALIEXPRESS_ADDRESS_NOT_FOUND");

        mockMvc.perform(post("/bff/stripe/webhook")
                        .contentType(MediaType.APPLICATION_JSON)
                        .header("Stripe-Signature", signature(payload))
                        .content(payload))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("PROCESSED"))
                .andExpect(jsonPath("$.aliExpressOrderId").value("AE-RETRY-1"));

        StripeFulfillmentJobEntity succeededJob = fulfillmentJobRepository
                .findByStripeSessionId("cs_test_retry_1")
                .orElseThrow();
        var attempts = fulfillmentAttemptRepository
                .findAllByFulfillmentJobIdOrderByAttemptNumber(succeededJob.getId());
        org.assertj.core.api.Assertions.assertThat(attempts).extracting(StripeFulfillmentAttemptEntity::getStatus)
                .containsExactly("FAILED", "SUCCEEDED");
        org.assertj.core.api.Assertions.assertThat(attempts).extracting(StripeFulfillmentAttemptEntity::getAttemptNumber)
                .containsExactly(1, 2);
    }

    @Test
    void keepsAliExpressSubmissionBlockedAfterTimeoutAndStripeRedelivery() throws Exception {
        when(aliExpressClient.post(eq("Bearer stripe-webhook"), eq("/api/aliexpress/orders"), any(), any()))
                .thenThrow(new AliExpressExchangeUpstreamException(
                        HttpStatus.BAD_GATEWAY,
                        Map.of(
                                "status", "ALIEXPRESS_UPSTREAM_ERROR",
                                "submissionState", "UNKNOWN",
                                "message", "supplier response was lost after submission"
                        ),
                        new RuntimeException("timeout after request write")
                ));
        String payload = checkoutCompletedPayload(
                "evt_checkout_timeout_1",
                "cs_test_timeout_1",
                "store-order-timeout-1"
        );

        mockMvc.perform(post("/bff/stripe/webhook")
                        .contentType(MediaType.APPLICATION_JSON)
                        .header("Stripe-Signature", signature(payload))
                        .content(payload))
                .andExpect(status().isBadGateway())
                .andExpect(jsonPath("$.status").value("ALIEXPRESS_FULFILLMENT_FAILED"));

        mockMvc.perform(post("/bff/stripe/webhook")
                        .contentType(MediaType.APPLICATION_JSON)
                        .header("Stripe-Signature", signature(payload))
                        .content(payload))
                .andExpect(status().isConflict());

        verify(aliExpressClient, times(1)).post(
                eq("Bearer stripe-webhook"),
                eq("/api/aliexpress/orders"),
                any(),
                any(ParameterizedTypeReference.class)
        );
        StripeFulfillmentJobEntity job = fulfillmentJobRepository
                .findByStripeSessionId("cs_test_timeout_1")
                .orElseThrow();
        org.assertj.core.api.Assertions.assertThat(job.getStatus()).isEqualTo("FAILED");
        org.assertj.core.api.Assertions.assertThat(job.getErrorMessage()).contains("requires reconciliation");
        org.assertj.core.api.Assertions.assertThat(fulfillmentAttemptRepository
                        .findAllByFulfillmentJobIdOrderByAttemptNumber(job.getId()))
                .extracting(StripeFulfillmentAttemptEntity::getStatus)
                .containsExactly("FAILED", "FAILED");
    }

    @Test
    void handlesCurrentStripeCollectedShippingDetailsShape() throws Exception {
        when(aliExpressClient.post(eq("Bearer stripe-webhook"), eq("/api/aliexpress/orders"), any(), any()))
                .thenReturn(Map.of("aliExpressOrderId", "SANDBOX-AE-1002", "status", "WAIT_SELLER_SEND_GOODS"));
        String payload = checkoutCompletedPayload(
                "evt_checkout_paid_current",
                "cs_test_current",
                "store-order-current",
                true
        );

        mockMvc.perform(post("/bff/stripe/webhook")
                        .contentType(MediaType.APPLICATION_JSON)
                        .header("Stripe-Signature", signature(payload))
                        .content(payload))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("PROCESSED"))
                .andExpect(jsonPath("$.aliExpressOrderId").value("SANDBOX-AE-1002"));

        verify(aliExpressClient, times(1)).post(
                eq("Bearer stripe-webhook"),
                eq("/api/aliexpress/orders"),
                any(),
                any(ParameterizedTypeReference.class)
        );
    }

    @Test
    void rejectsInvalidSignature() throws Exception {
        String payload = checkoutCompletedPayload("evt_bad_signature", "cs_test_bad", "store-order-bad");

        mockMvc.perform(post("/bff/stripe/webhook")
                        .contentType(MediaType.APPLICATION_JSON)
                        .header("Stripe-Signature", "t=%d,v1=bad".formatted(Instant.now().getEpochSecond()))
                        .content(payload))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.status").value("INVALID_STRIPE_SIGNATURE"));
    }

    private String checkoutCompletedPayload(String eventId, String sessionId, String storeOrderId) {
        return checkoutCompletedPayload(eventId, sessionId, storeOrderId, false);
    }

    private String checkoutCompletedPayload(
            String eventId,
            String sessionId,
            String storeOrderId,
            boolean currentAddressShape
    ) {
        String shippingDetails = currentAddressShape
                ? """
                      "collected_information": {
                        "shipping_details": {
                          "name": "Jan Kowalski",
                          "phone": "+48123123123",
                          "address": {
                            "country": "PL",
                            "state": "Mazowieckie",
                            "city": "Warszawa",
                            "line1": "Prosta 1",
                            "line2": "12",
                            "postal_code": "00-001"
                          }
                        }
                      }
                  """
                : """
                      "shipping_details": {
                        "name": "Jan Kowalski",
                        "phone": "+48123123123",
                        "address": {
                          "country": "PL",
                          "state": "Mazowieckie",
                          "city": "Warszawa",
                          "line1": "Prosta 1",
                          "line2": "12",
                          "postal_code": "00-001"
                        }
                      }
                  """;
        return """
                {
                  "id": "%s",
                  "type": "checkout.session.completed",
                  "created": %d,
                  "data": {
                    "object": {
                      "id": "%s",
                      "payment_status": "paid",
                      "payment_intent": "pi_test_123",
                      "amount_total": 1234,
                      "currency": "pln",
                      "client_reference_id": "%s",
                      "metadata": {
                        "store_order_id": "%s",
                        "product_id": "shop-product-1",
                        "quantity": "1",
                        "source_preference": "ALLOW_BACKUP",
                        "logistics_service_name": "CAINIAO_STANDARD"
                      },
                %s,
                      "customer_details": {
                        "email": "jan@example.com"
                      }
                    }
                  }
                }
                """.formatted(
                eventId,
                Instant.now().getEpochSecond(),
                sessionId,
                storeOrderId,
                storeOrderId,
                shippingDetails.indent(18).stripTrailing()
        );
    }

    private String signature(String payload) throws Exception {
        long timestamp = Instant.now().getEpochSecond();
        String signedPayload = timestamp + "." + payload;
        Mac mac = Mac.getInstance("HmacSHA256");
        mac.init(new SecretKeySpec("whsec_test".getBytes(StandardCharsets.UTF_8), "HmacSHA256"));
        String digest = HexFormat.of().formatHex(mac.doFinal(signedPayload.getBytes(StandardCharsets.UTF_8)));
        return "t=%d,v1=%s".formatted(timestamp, digest);
    }
}
