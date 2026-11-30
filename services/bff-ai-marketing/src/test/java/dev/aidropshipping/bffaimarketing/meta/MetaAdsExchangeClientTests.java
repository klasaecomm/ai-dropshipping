package dev.aidropshipping.bffaimarketing.meta;

import org.junit.jupiter.api.Test;
import org.slf4j.MDC;
import org.springframework.core.ParameterizedTypeReference;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.test.web.client.MockRestServiceServer;
import org.springframework.web.client.RestClient;
import dev.aidropshipping.bffaimarketing.config.MetaAdsExchangeProperties;

import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.header;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.requestTo;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withStatus;

class MetaAdsExchangeClientTests {

    @org.junit.jupiter.params.ParameterizedTest
    @org.junit.jupiter.params.provider.ValueSource(strings={"panel-launch:dff76bdb-1494-486a-ae81-05fd9ec66358","key & product=other","literal%3A+value/segment?#"})
    void recoveryKeyReachesUpstreamExactlyOnceEncoded(String key) {
        var builder=RestClient.builder().baseUrl("https://meta-exchange.test");
        var server=MockRestServiceServer.bindTo(builder).build();
        var client=new MetaAdsExchangeClient(builder.build(),new MetaAdsExchangeProperties("https://meta-exchange.test","meta-service-token"));
        var account=java.util.UUID.fromString("00000000-0000-0000-0000-000000000001");
        String encoded=java.net.URLEncoder.encode(key,java.nio.charset.StandardCharsets.UTF_8).replace("+","%20");
        server.expect(requestTo("https://meta-exchange.test/api/meta/accounts/"+account+"/launch/full/by-key?idempotencyKey="+encoded))
                .andExpect(header(HttpHeaders.AUTHORIZATION,"Bearer meta-service-token"))
                .andRespond(withStatus(HttpStatus.OK).contentType(MediaType.APPLICATION_JSON).body("{\"launch\":{\"name\":\"Existing attempt\"}}"));
        assertThat(new MetaBffController(client).fullLaunchByKey("Bearer panel-token",account,key)).containsKey("launch");
        server.verify();
    }

    private static final ParameterizedTypeReference<Map<String, Object>> MAP_RESPONSE =
            new ParameterizedTypeReference<>() {
            };

    @Test
    void preservesStructuredUpstreamErrorBodyAndHttpStatus() {
        RestClient.Builder builder = RestClient.builder().baseUrl("https://meta-exchange.test");
        MockRestServiceServer server = MockRestServiceServer.bindTo(builder).build();
        MetaAdsExchangeClient client = new MetaAdsExchangeClient(
                builder.build(),
                new MetaAdsExchangeProperties("https://meta-exchange.test", "meta-service-token"));

        server.expect(requestTo("https://meta-exchange.test/api/meta/accounts/account-1/launch/full/validate"))
                .andExpect(header(HttpHeaders.AUTHORIZATION, "Bearer meta-service-token"))
                .andRespond(withStatus(HttpStatus.NOT_FOUND)
                        .contentType(MediaType.APPLICATION_JSON)
                        .body("""
                                {
                                  "status": "NOT_FOUND",
                                  "message": "Meta asset not found: asset-1"
                                }
                                """));

        assertThatThrownBy(() -> client.post(
                "Bearer test-token",
                "/api/meta/accounts/account-1/launch/full/validate",
                Map.of("name", "Launch"),
                MAP_RESPONSE
        ))
                .isInstanceOf(MetaAdsExchangeUpstreamException.class)
                .satisfies(exception -> {
                    MetaAdsExchangeUpstreamException upstream = (MetaAdsExchangeUpstreamException) exception;
                    assertThat(upstream.statusCode()).isEqualTo(HttpStatus.NOT_FOUND);
                    assertThat(upstream.body()).isInstanceOf(Map.class);
                    Map<?, ?> body = (Map<?, ?>) upstream.body();
                    assertThat(body.get("status")).isEqualTo("NOT_FOUND");
                    assertThat(body.get("message")).isEqualTo("Meta asset not found: asset-1");
                });

        server.verify();
    }

    @Test
    void wrapsPlainTextUpstreamErrorsAsMessageBody() {
        RestClient.Builder builder = RestClient.builder().baseUrl("https://meta-exchange.test");
        MockRestServiceServer server = MockRestServiceServer.bindTo(builder).build();
        MetaAdsExchangeClient client = new MetaAdsExchangeClient(
                builder.build(),
                new MetaAdsExchangeProperties("https://meta-exchange.test", "meta-service-token"));

        server.expect(requestTo("https://meta-exchange.test/api/meta/accounts"))
                .andRespond(withStatus(HttpStatus.BAD_GATEWAY)
                        .contentType(MediaType.TEXT_PLAIN)
                        .body("upstream unavailable"));

        assertThatThrownBy(() -> client.get("Bearer test-token", "/api/meta/accounts", MAP_RESPONSE))
                .isInstanceOf(MetaAdsExchangeUpstreamException.class)
                .satisfies(exception -> {
                    MetaAdsExchangeUpstreamException upstream = (MetaAdsExchangeUpstreamException) exception;
                    assertThat(upstream.statusCode()).isEqualTo(HttpStatus.BAD_GATEWAY);
                    assertThat(upstream.body()).hasFieldOrPropertyWithValue("message", "upstream unavailable");
                });

        server.verify();
    }

    @Test
    void propagatesRequestIdToMetaAdsExchange() {
        RestClient.Builder builder = RestClient.builder().baseUrl("https://meta-exchange.test");
        MockRestServiceServer server = MockRestServiceServer.bindTo(builder).build();
        MetaAdsExchangeClient client = new MetaAdsExchangeClient(
                builder.build(),
                new MetaAdsExchangeProperties("https://meta-exchange.test", "meta-service-token"));

        server.expect(requestTo("https://meta-exchange.test/api/meta/accounts?limit=1"))
                .andExpect(header("X-Request-Id", "request-meta-123"))
                .andRespond(withStatus(HttpStatus.OK)
                        .contentType(MediaType.APPLICATION_JSON)
                        .body("{}"));

        MDC.put("requestId", "request-meta-123");
        try {
            client.get("Bearer test-token", "/api/meta/accounts?limit=1", MAP_RESPONSE);
        } finally {
            MDC.remove("requestId");
        }

        server.verify();
    }
}
