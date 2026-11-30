package dev.aidropshipping.bffaimarketing.aliexpress;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.util.function.Supplier;
import lombok.extern.slf4j.Slf4j;
import org.slf4j.MDC;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.core.ParameterizedTypeReference;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatusCode;
import org.springframework.http.MediaType;
import org.springframework.stereotype.Component;
import org.springframework.util.StringUtils;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.RestClientResponseException;
import dev.aidropshipping.bffaimarketing.config.AliExpressExchangeProperties;

@Component
@Slf4j
public class AliExpressExchangeClient {

    private static final ObjectMapper OBJECT_MAPPER = new ObjectMapper();

    @Qualifier("aliExpressExchangeRestClient")
    private final RestClient restClient;
    private final AliExpressExchangeProperties properties;

    AliExpressExchangeClient(
            @Qualifier("aliExpressExchangeRestClient") RestClient restClient,
            AliExpressExchangeProperties properties
    ) {
        this.restClient = restClient;
        this.properties = properties;
    }

    public <T> T get(String authorization, String path, ParameterizedTypeReference<T> responseType) {
        return exchange("GET", path, () -> restClient.get()
                .uri(path)
                .headers(this::addServiceHeaders)
                .retrieve()
                .body(responseType));
    }

    public <T> T post(String authorization, String path, Object body, ParameterizedTypeReference<T> responseType) {
        return exchange("POST", path, () -> restClient.post()
                .uri(path)
                .headers(this::addServiceHeaders)
                .contentType(MediaType.APPLICATION_JSON)
                .body(body)
                .retrieve()
                .body(responseType));
    }

    public <T> T put(String authorization, String path, Object body, ParameterizedTypeReference<T> responseType) {
        return exchange("PUT", path, () -> restClient.put()
                .uri(path)
                .headers(this::addServiceHeaders)
                .contentType(MediaType.APPLICATION_JSON)
                .body(body)
                .retrieve()
                .body(responseType));
    }

    public <T> T patch(String authorization, String path, Object body, ParameterizedTypeReference<T> responseType) {
        return exchange("PATCH", path, () -> restClient.patch()
                .uri(path)
                .headers(this::addServiceHeaders)
                .contentType(MediaType.APPLICATION_JSON)
                .body(body)
                .retrieve()
                .body(responseType));
    }

    public <T> T delete(String authorization, String path, ParameterizedTypeReference<T> responseType) {
        return exchange("DELETE", path, () -> restClient.delete()
                .uri(path)
                .headers(this::addServiceHeaders)
                .retrieve()
                .body(responseType));
    }

    private String serviceAuthorization() {
        if (!StringUtils.hasText(properties.serviceToken())) {
            throw new IllegalStateException("AliExpress Exchange service token is not configured");
        }
        return "Bearer " + properties.serviceToken();
    }

    private void addServiceHeaders(HttpHeaders headers) {
        headers.set(HttpHeaders.AUTHORIZATION, serviceAuthorization());
        String requestId = MDC.get("requestId");
        if (StringUtils.hasText(requestId)) {
            headers.set("X-Request-Id", requestId);
        }
    }

    private <T> T exchange(String method, String path, Supplier<T> supplier) {
        long startedAt = System.nanoTime();
        String loggedPath = pathWithoutQuery(path);
        log.debug("aliexpress_exchange stage=request_started method={} path={}", method, loggedPath);
        try {
            T response = supplier.get();
            log.info(
                    "aliexpress_exchange stage=request_completed method={} path={} durationMs={}",
                    method,
                    loggedPath,
                    elapsedMillis(startedAt)
            );
            return response;
        } catch (RestClientResponseException exception) {
            log.warn(
                    "aliexpress_exchange stage=upstream_rejected method={} path={} httpStatus={} durationMs={}",
                    method,
                    loggedPath,
                    exception.getStatusCode().value(),
                    elapsedMillis(startedAt)
            );
            throw new AliExpressExchangeUpstreamException(exception.getStatusCode(), upstreamBody(exception), exception);
        } catch (RuntimeException exception) {
            log.error(
                    "aliexpress_exchange stage=request_failed method={} path={} errorType={} durationMs={}",
                    method,
                    loggedPath,
                    exception.getClass().getSimpleName(),
                    elapsedMillis(startedAt)
            );
            throw exception;
        }
    }

    private long elapsedMillis(long startedAt) {
        return (System.nanoTime() - startedAt) / 1_000_000;
    }

    private String pathWithoutQuery(String path) {
        int queryStart = path.indexOf('?');
        return queryStart >= 0 ? path.substring(0, queryStart) : path;
    }

    private Object upstreamBody(RestClientResponseException exception) {
        String body = exception.getResponseBodyAsString();
        if (body == null || body.isBlank()) {
            return new UpstreamError(exception.getStatusText());
        }
        try {
            return OBJECT_MAPPER.readValue(body, Object.class);
        } catch (Exception ignored) {
            // Keep upstream diagnostics visible even when the body is not JSON.
        }
        return new UpstreamError(body);
    }

    private record UpstreamError(String message) {
    }
}
