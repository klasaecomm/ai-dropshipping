package dev.aidropshipping.bffaimarketing.meta;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.util.function.Supplier;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.slf4j.MDC;
import org.springframework.core.ParameterizedTypeReference;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatusCode;
import org.springframework.http.MediaType;
import org.springframework.stereotype.Component;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.RestClientResponseException;
import org.springframework.util.StringUtils;
import dev.aidropshipping.bffaimarketing.config.MetaAdsExchangeProperties;

@Component
@RequiredArgsConstructor
@Slf4j
public class MetaAdsExchangeClient {

    private static final ObjectMapper OBJECT_MAPPER = new ObjectMapper();

    private final RestClient metaAdsExchangeRestClient;
    private final MetaAdsExchangeProperties properties;

    public <T> T get(String authorization, String path, ParameterizedTypeReference<T> responseType) {
        return exchange("GET", path, () -> metaAdsExchangeRestClient.get()
                        .uri(path)
                        .headers(this::addServiceHeaders)
                        .retrieve()
                        .body(responseType));
    }

    <T> T getWithUriVariables(String authorization, String path, java.util.Map<String, ?> variables,
            ParameterizedTypeReference<T> responseType) {
        return exchange("GET", path, () -> metaAdsExchangeRestClient.get()
                .uri(path, variables)
                .headers(this::addServiceHeaders)
                .retrieve()
                .body(responseType));
    }

    <T> T post(String authorization, String path, Object body, ParameterizedTypeReference<T> responseType) {
        return exchange("POST", path, () -> metaAdsExchangeRestClient.post()
                        .uri(path)
                        .headers(this::addServiceHeaders)
                        .contentType(MediaType.APPLICATION_JSON)
                        .body(body == null ? new EmptyBody() : body)
                        .retrieve()
                        .body(responseType));
    }

    <T> T patch(String authorization, String path, Object body, ParameterizedTypeReference<T> responseType) {
        return exchange("PATCH", path, () -> metaAdsExchangeRestClient.patch()
                        .uri(path)
                        .headers(this::addServiceHeaders)
                        .contentType(MediaType.APPLICATION_JSON)
                        .body(body)
                        .retrieve()
                        .body(responseType));
    }

    <T> T delete(String authorization, String path, ParameterizedTypeReference<T> responseType) {
        return exchange("DELETE", path, () -> metaAdsExchangeRestClient.delete()
                        .uri(path)
                        .headers(this::addServiceHeaders)
                        .retrieve()
                        .body(responseType));
    }

    private String serviceAuthorization() {
        if (!StringUtils.hasText(properties.serviceToken())) {
            throw new IllegalStateException("Meta Ads Exchange service token is not configured");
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
        log.debug("meta_ads_exchange stage=request_started method={} path={}", method, loggedPath);
        try {
            T response = supplier.get();
            log.info(
                    "meta_ads_exchange stage=request_completed method={} path={} durationMs={}",
                    method,
                    loggedPath,
                    elapsedMillis(startedAt)
            );
            return response;
        } catch (RestClientResponseException exception) {
            log.warn(
                    "meta_ads_exchange stage=upstream_rejected method={} path={} httpStatus={} durationMs={}",
                    method,
                    loggedPath,
                    exception.getStatusCode().value(),
                    elapsedMillis(startedAt)
            );
            throw new MetaAdsExchangeUpstreamException(exception.getStatusCode(), upstreamBody(exception), exception);
        } catch (RuntimeException exception) {
            log.error(
                    "meta_ads_exchange stage=request_failed method={} path={} errorType={} durationMs={}",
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
            // Fall through to the raw body. This keeps upstream diagnostics visible.
        }
        return new UpstreamError(body);
    }

    private record EmptyBody() {
    }

    private record UpstreamError(String message) {
    }
}

class MetaAdsExchangeUpstreamException extends RuntimeException {

    private final HttpStatusCode statusCode;
    private final Object body;

    MetaAdsExchangeUpstreamException(HttpStatusCode statusCode, Object body, Throwable cause) {
        super("Meta Ads Exchange upstream request failed", cause);
        this.statusCode = statusCode;
        this.body = body;
    }

    HttpStatusCode statusCode() {
        return statusCode;
    }

    Object body() {
        return body;
    }
}
