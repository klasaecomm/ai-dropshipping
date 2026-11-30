package dev.aidropshipping.bffaimarketing.aliexpress;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.header;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.requestTo;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withStatus;

import java.util.Map;
import org.junit.jupiter.api.Test;
import org.slf4j.MDC;
import org.springframework.core.ParameterizedTypeReference;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.test.web.client.MockRestServiceServer;
import org.springframework.web.client.RestClient;
import dev.aidropshipping.bffaimarketing.config.AliExpressExchangeProperties;

class AliExpressExchangeClientTests {

    private static final ParameterizedTypeReference<Map<String, Object>> MAP_RESPONSE =
            new ParameterizedTypeReference<>() {
            };
    private static final AliExpressExchangeProperties PROPERTIES =
            new AliExpressExchangeProperties(
                    "https://aliexpress-exchange.test",
                    "exchange-service-token",
                    null,
                    null
            );

    @Test
    void forwardsAuthorizationHeaderAndPreservesStructuredErrors() {
        RestClient.Builder builder = RestClient.builder().baseUrl("https://aliexpress-exchange.test");
        MockRestServiceServer server = MockRestServiceServer.bindTo(builder).build();
        AliExpressExchangeClient client = new AliExpressExchangeClient(builder.build(), PROPERTIES);

        server.expect(requestTo("https://aliexpress-exchange.test/api/aliexpress/orders"))
                .andExpect(header(HttpHeaders.AUTHORIZATION, "Bearer exchange-service-token"))
                .andRespond(withStatus(HttpStatus.BAD_GATEWAY)
                        .contentType(MediaType.APPLICATION_JSON)
                        .body("""
                                {
                                  "status": "ALIEXPRESS_UPSTREAM_ERROR",
                                  "message": "AliExpress API rejected request"
                                }
                                """));

        assertThatThrownBy(() -> client.post(
                "Bearer test-token",
                "/api/aliexpress/orders",
                Map.of("externalOrderId", "store-order-1"),
                MAP_RESPONSE
        ))
                .isInstanceOf(AliExpressExchangeUpstreamException.class)
                .satisfies(exception -> {
                    AliExpressExchangeUpstreamException upstream = (AliExpressExchangeUpstreamException) exception;
                    assertThat(upstream.statusCode()).isEqualTo(HttpStatus.BAD_GATEWAY);
                    assertThat(upstream.body()).isInstanceOf(Map.class);
                    Map<String, Object> body = (Map<String, Object>) upstream.body();
                    assertThat(body)
                            .containsEntry("status", "ALIEXPRESS_UPSTREAM_ERROR")
                            .containsEntry("message", "AliExpress API rejected request");
                });

        server.verify();
    }

    @Test
    void propagatesRequestIdToAliExpressExchange() {
        RestClient.Builder builder = RestClient.builder().baseUrl("https://aliexpress-exchange.test");
        MockRestServiceServer server = MockRestServiceServer.bindTo(builder).build();
        AliExpressExchangeClient client = new AliExpressExchangeClient(builder.build(), PROPERTIES);

        server.expect(requestTo("https://aliexpress-exchange.test/api/aliexpress/orders?status=PAID"))
                .andExpect(header("X-Request-Id", "request-ali-123"))
                .andRespond(withStatus(HttpStatus.OK)
                        .contentType(MediaType.APPLICATION_JSON)
                        .body("{}"));

        MDC.put("requestId", "request-ali-123");
        try {
            client.get(
                    "Bearer test-token",
                    "/api/aliexpress/orders?status=PAID",
                    MAP_RESPONSE
            );
        } finally {
            MDC.remove("requestId");
        }

        server.verify();
    }
}
