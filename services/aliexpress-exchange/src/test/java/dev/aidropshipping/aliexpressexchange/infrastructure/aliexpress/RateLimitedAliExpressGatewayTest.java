package dev.aidropshipping.aliexpressexchange.infrastructure.aliexpress;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import io.github.bucket4j.Bandwidth;
import io.github.bucket4j.Bucket;
import java.time.Duration;
import java.util.Map;
import org.junit.jupiter.api.Test;

class RateLimitedAliExpressGatewayTest {

    private final ObjectMapper objectMapper = new ObjectMapper();

    @Test
    void delegatesRequestWhenTokenIsAvailable() {
        CapturingGateway delegate = new CapturingGateway(objectMapper.createObjectNode().put("status", "OK"));
        RateLimitedAliExpressGateway gateway = new RateLimitedAliExpressGateway(delegate, bucket(1));

        JsonNode response = gateway.execute("aliexpress.ds.product.get", Map.of("product_id", "100500123"));

        assertThat(response.get("status").asText()).isEqualTo("OK");
        assertThat(delegate.calls).isEqualTo(1);
        assertThat(delegate.method).isEqualTo("aliexpress.ds.product.get");
    }

    @Test
    void rejectsRequestWhenBucketIsEmpty() {
        CapturingGateway delegate = new CapturingGateway(objectMapper.createObjectNode().put("status", "OK"));
        RateLimitedAliExpressGateway gateway = new RateLimitedAliExpressGateway(delegate, bucket(1));

        gateway.execute("aliexpress.ds.product.get", Map.of());

        assertThatThrownBy(() -> gateway.execute("aliexpress.ds.product.get", Map.of()))
                .isInstanceOf(AliExpressRateLimitedException.class)
                .hasMessage("AliExpress API rate limit exceeded");
        assertThat(delegate.calls).isEqualTo(1);
    }

    @Test
    void keywordSearchGoesThroughDedicatedDelegateCallAndConsumesToken() {
        CapturingGateway delegate = new CapturingGateway(objectMapper.createObjectNode().put("code", "00"));
        RateLimitedAliExpressGateway gateway = new RateLimitedAliExpressGateway(delegate, bucket(1));

        gateway.textSearch(Map.of("keyWord", "shoe dryer"));

        assertThat(delegate.textSearches).isEqualTo(1);
        assertThat(delegate.calls).isZero();
        assertThatThrownBy(() -> gateway.textSearch(Map.of("keyWord", "shoe dryer")))
                .isInstanceOf(AliExpressRateLimitedException.class);
    }

    @Test
    void overridesEveryGatewayMethodSoNoCallSkipsTheLimiterOrItsDedicatedPath() {
        // If a gateway method is not forwarded here, the call falls back to
        // execute() and fails. Each new gateway method must be forwarded explicitly.
        for (var method : AliExpressGateway.class.getMethods()) {
            assertThat(java.util.Arrays.stream(RateLimitedAliExpressGateway.class.getDeclaredMethods())
                    .anyMatch(own -> own.getName().equals(method.getName())
                            && java.util.Arrays.equals(own.getParameterTypes(), method.getParameterTypes())))
                    .as("RateLimitedAliExpressGateway overrides %s", method)
                    .isTrue();
        }
    }

    @Test
    void appliesDefaultConservativeLimitProperties() {
        AliExpressRateLimitProperties properties = new AliExpressRateLimitProperties(null, null, null, null, null);

        assertThat(properties.isEnabled()).isTrue();
        assertThat(properties.capacity()).isEqualTo(2L);
        assertThat(properties.refillTokens()).isEqualTo(2L);
        assertThat(properties.refillPeriod()).isEqualTo(Duration.ofSeconds(1));
    }

    private static Bucket bucket(long capacity) {
        return Bucket.builder()
                .addLimit(Bandwidth.builder()
                        .capacity(capacity)
                        .refillGreedy(capacity, Duration.ofHours(1))
                        .build())
                .build();
    }

    private static class CapturingGateway implements AliExpressGateway {

        private final JsonNode response;
        private int calls;
        private int textSearches;
        private String method;

        private CapturingGateway(JsonNode response) {
            this.response = response;
        }

        @Override
        public JsonNode execute(String method, Map<String, ?> businessParams) {
            calls++;
            this.method = method;
            return response;
        }

        @Override
        public JsonNode textSearch(Map<String, String> params) {
            textSearches++;
            return response;
        }
    }
}
