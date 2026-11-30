package dev.aidropshipping.aliexpressexchange.infrastructure.aliexpress;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.util.Map;
import java.util.TreeMap;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Component;
import org.springframework.web.client.RestClient;
import org.springframework.web.util.UriComponentsBuilder;
import dev.aidropshipping.aliexpressexchange.domain.model.AliExpressOAuthToken;
import dev.aidropshipping.aliexpressexchange.domain.port.AliExpressOAuthPort;

@Component
@Profile("!sandbox")
@RequiredArgsConstructor
@Slf4j
class AliExpressOAuthClient implements AliExpressOAuthPort {

    private static final String CREATE_TOKEN_API_NAME = "/auth/token/create";
    private static final String REFRESH_TOKEN_API_NAME = "/auth/token/refresh";
    private static final String SIGN_METHOD = "sha256";
    private static final String PLACEHOLDER_VALUE = "change-me";

    private final AliExpressApiProperties properties;
    private final ObjectMapper objectMapper;
    private final RestClient.Builder restClientBuilder;

    @Override
    public AliExpressOAuthToken exchangeAuthorizationCode(String code) {
        return requestToken("authorization_code", CREATE_TOKEN_API_NAME, Map.of("code", code));
    }

    @Override
    public AliExpressOAuthToken refreshAccessToken(String refreshToken) {
        return requestToken("refresh_token", REFRESH_TOKEN_API_NAME, Map.of("refresh_token", refreshToken));
    }

    private AliExpressOAuthToken requestToken(
            String grantType,
            String apiName,
            Map<String, String> businessParams
    ) {
        long startedAt = System.nanoTime();
        log.info("aliexpress_oauth stage=token_request_started grantType={}", grantType);
        try {
            URI uri = tokenUri(apiName, businessParams);
            String responseBody = restClientBuilder.build()
                    .get()
                    .uri(uri)
                    .retrieve()
                    .body(String.class);
            AliExpressOAuthToken token = parseTokenResponse(responseBody);
            log.info(
                    "aliexpress_oauth stage=token_request_completed grantType={} expiresIn={} refreshExpiresIn={} hasRefreshToken={} durationMs={}",
                    grantType,
                    token.expiresIn(),
                    token.refreshExpiresIn(),
                    token.refreshToken() != null && !token.refreshToken().isBlank(),
                    elapsedMillis(startedAt)
            );
            return token;
        } catch (RuntimeException exception) {
            log.error(
                    "aliexpress_oauth stage=token_request_failed grantType={} errorType={} durationMs={}",
                    grantType,
                    exception.getClass().getSimpleName(),
                    elapsedMillis(startedAt)
            );
            throw new AliExpressApiException("AliExpress OAuth token request failed: " + exception.getClass().getSimpleName());
        }
    }

    private long elapsedMillis(long startedAt) {
        return (System.nanoTime() - startedAt) / 1_000_000;
    }

    URI tokenUri(String apiName, Map<String, String> businessParams) {
        Map<String, String> params = new TreeMap<>();
        params.put("app_key", requiredCredential(properties.appKey(), "AliExpress app key"));
        params.putAll(businessParams);
        params.put("sign_method", SIGN_METHOD);
        params.put("timestamp", String.valueOf(System.currentTimeMillis()));
        String signature = signature(apiName, params, requiredCredential(properties.appSecret(), "AliExpress app secret"));

        UriComponentsBuilder builder = UriComponentsBuilder
                .fromUriString(AliExpressApiClient.normalizeServerUrl(properties.baseUrl()))
                .path("/rest")
                .path(apiName);
        params.forEach((key, value) -> builder.queryParam(key, "{" + key + "}"));
        builder.queryParam("sign", signature);
        return builder.encode().buildAndExpand(params).toUri();
    }

    private AliExpressOAuthToken parseTokenResponse(String responseBody) {
        try {
            JsonNode root = objectMapper.readTree(responseBody);
            JsonNode error = root.findValue("error_response");
            if (error != null && !error.isNull()) {
                throw new AliExpressApiException("AliExpress OAuth token request rejected: %s".formatted(errorMessage(error)));
            }
            String accessToken = text(root, "access_token");
            if (accessToken == null) {
                throw new AliExpressApiException("AliExpress OAuth token response does not contain access_token");
            }
            return new AliExpressOAuthToken(
                    accessToken,
                    text(root, "refresh_token"),
                    longValue(root, "expires_in"),
                    longValue(root, "refresh_expires_in"),
                    text(root, "account"),
                    text(root, "account_platform"),
                    text(root, "seller_id"),
                    text(root, "user_id"),
                    responseBody
            );
        } catch (JsonProcessingException exception) {
            throw new AliExpressApiException("AliExpress OAuth token response is not valid JSON", exception);
        }
    }

    private static String signature(String apiName, Map<String, String> params, String appSecret) {
        StringBuilder signBase = new StringBuilder(apiName);
        params.forEach((key, value) -> signBase.append(key).append(value));
        try {
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(appSecret.getBytes(StandardCharsets.UTF_8), "HmacSHA256"));
            byte[] bytes = mac.doFinal(signBase.toString().getBytes(StandardCharsets.UTF_8));
            StringBuilder hex = new StringBuilder(bytes.length * 2);
            for (byte value : bytes) {
                hex.append("%02X".formatted(value));
            }
            return hex.toString();
        } catch (Exception exception) {
            throw new AliExpressApiException("Could not sign AliExpress OAuth token request", exception);
        }
    }

    private static String errorMessage(JsonNode error) {
        String code = text(error, "code");
        String message = firstPresent(text(error, "msg"), text(error, "sub_msg"));
        String requestId = text(error, "request_id");
        String result = code == null ? message : message == null ? code : "%s - %s".formatted(code, message);
        if (result == null) {
            return "Unknown AliExpress OAuth error";
        }
        return requestId == null ? result : "%s (requestId=%s)".formatted(result, requestId);
    }

    private static String text(JsonNode node, String fieldName) {
        JsonNode value = node.findValue(fieldName);
        return value == null || value.isNull() || value.asText().isBlank() ? null : value.asText();
    }

    private static long longValue(JsonNode node, String fieldName) {
        JsonNode value = node.findValue(fieldName);
        return value == null || !value.canConvertToLong() ? 0 : value.asLong();
    }

    private static String firstPresent(String... values) {
        for (String value : values) {
            if (value != null && !value.isBlank()) {
                return value;
            }
        }
        return null;
    }

    private static String requiredCredential(String value, String name) {
        if (value == null || value.isBlank()) {
            throw new AliExpressApiException("%s is required".formatted(name));
        }
        if (PLACEHOLDER_VALUE.equals(value)) {
            throw new AliExpressApiException("%s is not configured; the configured value is still a placeholder".formatted(name));
        }
        return value;
    }
}
