package dev.aidropshipping.bffaimarketing.config;

import static org.assertj.core.api.Assertions.assertThat;

import java.net.URI;
import org.junit.jupiter.api.Test;
import org.slf4j.MDC;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.mock.http.client.MockClientHttpRequest;
import org.springframework.mock.http.client.MockClientHttpResponse;

class RestClientConfigurationTest {

    @Test
    void propagatesCorrelationIdToAliExpressExchange() throws Exception {
        RestClientConfiguration configuration = new RestClientConfiguration();
        MockClientHttpRequest request = new MockClientHttpRequest(
                HttpMethod.GET,
                URI.create("https://aliexpress-exchange.test/health")
        );

        MDC.put(RequestCorrelationFilter.MDC_KEY, "checkout_12345678");
        try {
            configuration.correlationInterceptor().intercept(
                    request,
                    new byte[0],
                    (outboundRequest, body) -> {
                        assertThat(outboundRequest.getHeaders().getFirst(RequestCorrelationFilter.HEADER))
                                .isEqualTo("checkout_12345678");
                        return new MockClientHttpResponse(new byte[0], HttpStatus.OK);
                    }
            );
        } finally {
            MDC.remove(RequestCorrelationFilter.MDC_KEY);
        }
    }
}
