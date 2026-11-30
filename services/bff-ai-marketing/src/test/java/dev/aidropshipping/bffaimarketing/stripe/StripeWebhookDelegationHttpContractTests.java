package dev.aidropshipping.bffaimarketing.stripe;

import static org.mockito.Mockito.verifyNoInteractions;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.HexFormat;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.MediaType;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import dev.aidropshipping.bffaimarketing.aliexpress.AliExpressExchangeClient;

@SpringBootTest(properties = {
        "app.security.mock-token.enabled=true",
        "app.security.mock-token.token=test-token",
        "app.stripe.webhook.secret=whsec_test",
        "app.stripe.webhook.fulfillment-enabled=false",
        "app.address-cache.enabled=false"
})
@AutoConfigureMockMvc
class StripeWebhookDelegationHttpContractTests {

    @Autowired
    private MockMvc mockMvc;

    @Autowired
    private StripeWebhookEventRepository eventRepository;

    @Autowired
    private StripePaymentRepository paymentRepository;

    @Autowired
    private StripeFulfillmentJobRepository fulfillmentJobRepository;

    @MockitoBean
    private AliExpressExchangeClient aliExpressClient;

    @BeforeEach
    void clean() {
        fulfillmentJobRepository.deleteAll();
        paymentRepository.deleteAll();
        eventRepository.deleteAll();
    }

    @Test
    void delegatesGeneratedStoreFulfillmentToSupabaseByDefault() throws Exception {
        String payload = """
                {
                  "id": "evt_delegated_1",
                  "type": "checkout.session.completed",
                  "created": %d,
                  "data": {"object": {"id": "cs_delegated_1", "payment_status": "paid"}}
                }
                """.formatted(Instant.now().getEpochSecond());

        mockMvc.perform(post("/bff/stripe/webhook")
                        .contentType(MediaType.APPLICATION_JSON)
                        .header("Stripe-Signature", signature(payload))
                        .content(payload))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("DELEGATED_TO_SUPABASE"))
                .andExpect(jsonPath("$.owner").value("store-stripe-webhook"));

        verifyNoInteractions(aliExpressClient);
        org.assertj.core.api.Assertions.assertThat(paymentRepository.count()).isZero();
        org.assertj.core.api.Assertions.assertThat(fulfillmentJobRepository.count()).isZero();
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
