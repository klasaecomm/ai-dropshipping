package dev.aidropshipping.metaadsexchange.meta.application;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Component;
import org.springframework.web.client.RestClient;
import org.springframework.http.client.JdkClientHttpRequestFactory;
import java.net.http.HttpClient;
import java.time.Duration;
import dev.aidropshipping.metaadsexchange.config.meta.MetaGraphApiProperties;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAccountEntity;

import java.util.Map;

@Component
@RequiredArgsConstructor
class MetaGraphApiClient {

    private final MetaGraphApiProperties properties;
    private final ObjectMapper objectMapper;
    private final MetaApiRateLimiter rateLimiter;
    private final HttpClient httpClient = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(5)).build();

    private RestClient client() { return client(Duration.ofSeconds(30)); }

    private RestClient client(Duration timeout) {
        var factory = new JdkClientHttpRequestFactory(httpClient);
        factory.setReadTimeout(timeout);
        return RestClient.builder().baseUrl(properties.baseUrl()).requestFactory(factory).build();
    }

    String postWithLocalWait(MetaAccountEntity account,String operation,String path,String accessToken,Map<String,Object> body) {
        return rateLimiter.callUncheckedWithLocalWait(account,operation,()->post(path,accessToken,body));
    }
    String getWithLocalWait(MetaAccountEntity account,String operation,String path,String accessToken,Map<String,Object> query) {
        return rateLimiter.callUncheckedWithLocalWait(account,operation,()->get(path,accessToken,query));
    }


    String post(String path, String accessToken, Map<String, Object> body) {
        return client()
                .post()
                .uri(builder -> builder.path(path).build())
                .headers(headers -> headers.setBearerAuth(accessToken))
                .body(body)
                .retrieve()
                .body(String.class);
    }

    String post(MetaAccountEntity account, String operation, String path, String accessToken, Map<String, Object> body) {
        return rateLimiter.callUnchecked(account, operation, () -> post(path, accessToken, body));
    }

    String get(String path, String accessToken, Map<String, Object> queryParams) {
        return get(path,accessToken,queryParams,Duration.ofSeconds(30));
    }

    String get(String path, String accessToken, Map<String, Object> queryParams, Duration timeout) {
        return client(timeout)
                .get()
                .uri(builder -> {
                    builder.path(path);
                    queryParams.forEach(builder::queryParam);
                    return builder.build();
                })
                .headers(headers -> headers.setBearerAuth(accessToken))
                .retrieve()
                .body(String.class);
    }

    String get(MetaAccountEntity account, String operation, String path, String accessToken,
               Map<String, Object> queryParams) {
        return rateLimiter.callUnchecked(account, operation, () -> get(path, accessToken, queryParams));
    }

    String delete(String path, String accessToken) {
        return client()
                .delete()
                .uri(builder -> builder.path(path).build())
                .headers(headers -> headers.setBearerAuth(accessToken))
                .retrieve()
                .body(String.class);
    }

    String delete(MetaAccountEntity account, String operation, String path, String accessToken) {
        return rateLimiter.callUnchecked(account, operation, () -> delete(path, accessToken));
    }

    String idFrom(String responsePayload) {
        try {
            JsonNode node = objectMapper.readTree(responsePayload);
            JsonNode id = node.get("id");
            return id != null && !id.isNull() ? id.asText() : null;
        } catch (Exception exception) {
            return null;
        }
    }
}
