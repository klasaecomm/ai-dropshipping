package dev.aidropshipping.aliexpressexchange.infrastructure.aliexpress;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.global.iop.api.IopClient;
import com.global.iop.api.IopClientImpl;
import com.global.iop.api.IopRequest;
import com.global.iop.api.IopResponse;
import com.global.iop.domain.Protocol;
import com.global.iop.util.FileItem;
import com.global.iop.util.ApiException;
import java.util.Map;
import lombok.extern.slf4j.Slf4j;

@Slf4j
class AliExpressApiClient implements AliExpressGateway {

    private static final String SYNC_SUFFIX = "/sync";
    private static final String PLACEHOLDER_VALUE = "change-me";

    private final IopClient client;
    private final AliExpressApiProperties properties;
    private final ObjectMapper objectMapper;
    private final AliExpressAccessTokenProvider accessTokenProvider;

    AliExpressApiClient(
            AliExpressApiProperties properties,
            ObjectMapper objectMapper,
            AliExpressAccessTokenProvider accessTokenProvider
    ) {
        this(
                null,
                properties,
                objectMapper,
                accessTokenProvider
        );
    }

    AliExpressApiClient(
            IopClient client,
            AliExpressApiProperties properties,
            ObjectMapper objectMapper,
            AliExpressAccessTokenProvider accessTokenProvider
    ) {
        this.client = client;
        this.properties = properties;
        this.objectMapper = objectMapper;
        this.accessTokenProvider = accessTokenProvider;
    }

    @Override
    public JsonNode execute(String method, Map<String, ?> businessParams) {
        validateConfiguredCredentials();
        long startedAt = System.nanoTime();
        log.debug("Calling AliExpress API method={} paramKeys={}", method, businessParams.keySet());
        IopRequest request = new IopRequest(method);
        businessParams.forEach((key, value) -> request.addApiParameter(key, serialize(value)));
        try {
            IopResponse response = sdkClient().execute(
                    request,
                    requiredCredential(accessTokenProvider.currentAccessToken(), "AliExpress access token"),
                    Protocol.TOP
            );
            if (!response.isSuccess()) {
                String rejectionMessage = errorMessage(response);
                log.warn(
                        "AliExpress API method={} rejected request requestId={} errorCode={} subCode={} message={} durationMs={}",
                        method,
                        response.getGopRequestId(),
                        response.getGopErrorCode(),
                        response.getGopErrorSubCode(),
                        firstPresent(response.getGopErrorMessage(), response.getGopErrorSubMsg()),
                        elapsedMillis(startedAt)
                );
                String message = "AliExpress API rejected request: %s".formatted(rejectionMessage);
                if (AliExpressDeliveryAddressRejectedException.matches(rejectionMessage)) {
                    throw new AliExpressDeliveryAddressRejectedException(message);
                }
                throw new AliExpressApiException(message);
            }
            log.debug(
                    "AliExpress API method={} succeeded requestId={} responseBytes={} durationMs={}",
                    method,
                    response.getGopRequestId(),
                    response.getGopResponseBody() == null ? 0 : response.getGopResponseBody().length(),
                    elapsedMillis(startedAt)
            );
            return objectMapper.readTree(response.getGopResponseBody());
        } catch (ApiException exception) {
            log.warn(
                    "AliExpress SDK method={} failed before response was parsed exceptionType={} durationMs={}",
                    method,
                    exception.getClass().getSimpleName(),
                    elapsedMillis(startedAt)
            );
            throw new AliExpressApiException("AliExpress SDK request failed", exception);
        } catch (JsonProcessingException exception) {
            log.warn("AliExpress SDK method={} returned non-JSON response durationMs={}", method, elapsedMillis(startedAt), exception);
            throw new AliExpressApiException("AliExpress SDK response is not valid JSON", exception);
        }
    }

    /**
     * Keyword search answers with business code "00" on success (observed in practice:
     * every call was logged as "rejected errorCode=00 message=null"), so isSuccess() alone is wrong here.
     */
    @Override
    public JsonNode textSearch(Map<String, String> params) {
        validateConfiguredCredentials();
        IopRequest request = new IopRequest(AliExpressTextSearchService.METHOD);
        params.forEach(request::addApiParameter);
        try {
            IopResponse response = sdkClient().execute(
                    request,
                    requiredCredential(accessTokenProvider.currentAccessToken(), "AliExpress access token"),
                    Protocol.TOP
            );
            if (!response.isSuccess() && !"00".equals(response.getGopErrorCode())) {
                throw new AliExpressApiException("AliExpress text search rejected request: " + errorMessage(response));
            }
            return objectMapper.readTree(response.getGopResponseBody());
        } catch (ApiException exception) {
            throw new AliExpressApiException("AliExpress text search request failed", exception);
        } catch (JsonProcessingException exception) {
            throw new AliExpressApiException("AliExpress text search returned invalid JSON", exception);
        }
    }

    @Override
    public JsonNode imageSearch(byte[] imageBytes, int productCount, String shipTo) {
        return imageSearch(imageBytes, productCount, shipTo, null);
    }

    @Override
    public JsonNode imageSearch(byte[] imageBytes, int productCount, String shipTo, String sort) {
        validateConfiguredCredentials();
        if (imageBytes == null || imageBytes.length == 0 || imageBytes.length > 100_000) {
            throw new IllegalArgumentException("AliExpress image must be at most 100 KB");
        }
        IopRequest request = new IopRequest("aliexpress.ds.image.search");
        request.addApiParameter("target_language", "EN");
        request.addApiParameter("target_currency", "USD");
        request.addApiParameter("product_cnt", Integer.toString(Math.min(Math.max(productCount, 1), 50)));
        request.addApiParameter("shpt_to", shipTo);
        if (sort != null) request.addApiParameter("sort", sort);
        request.addFileParameter("image_file_bytes", new FileItem("product.jpg", imageBytes, "image/jpeg"));
        try {
            IopResponse response = sdkClient().execute(
                    request,
                    requiredCredential(accessTokenProvider.currentAccessToken(), "AliExpress access token"),
                    Protocol.TOP
            );
            if (!response.isSuccess()) {
                throw new AliExpressApiException("AliExpress image search rejected request: " + errorMessage(response));
            }
            return objectMapper.readTree(response.getGopResponseBody());
        } catch (ApiException exception) {
            throw new AliExpressApiException("AliExpress image search request failed", exception);
        } catch (JsonProcessingException exception) {
            throw new AliExpressApiException("AliExpress image search returned invalid JSON", exception);
        }
    }

    private long elapsedMillis(long startedAt) {
        return (System.nanoTime() - startedAt) / 1_000_000;
    }

    private String serialize(Object value) {
        if (value == null) {
            return null;
        }
        if (value instanceof String stringValue) {
            return stringValue;
        }
        try {
            return objectMapper.writeValueAsString(value);
        } catch (JsonProcessingException exception) {
            throw new IllegalArgumentException("Could not serialize AliExpress business parameter", exception);
        }
    }

    private static IopClient newClient(AliExpressApiProperties properties) {
        IopClientImpl client = new IopClientImpl(
                normalizeServerUrl(properties.baseUrl()),
                requiredCredential(properties.appKey(), "AliExpress app key"),
                requiredCredential(properties.appSecret(), "AliExpress app secret")
        );
        client.setSignMethod(properties.signMethod());
        return client;
    }

    private IopClient sdkClient() {
        return client == null ? newClient(properties) : client;
    }

    static String normalizeServerUrl(String baseUrl) {
        String value = requiredString(baseUrl, "AliExpress API base URL is required");
        if (value.endsWith(SYNC_SUFFIX)) {
            return value.substring(0, value.length() - SYNC_SUFFIX.length());
        }
        return value.endsWith("/") ? value.substring(0, value.length() - 1) : value;
    }

    private void validateConfiguredCredentials() {
        requiredCredential(properties.appKey(), "AliExpress app key");
        requiredCredential(properties.appSecret(), "AliExpress app secret");
    }

    private String errorMessage(IopResponse response) {
        String directMessage = firstPresent(
                response.getGopErrorMessage(),
                response.getGopErrorSubMsg()
        );
        String code = firstPresent(response.getGopErrorCode(), response.getGopErrorSubCode());
        String parsed = parseErrorResponseBody(response.getGopResponseBody());
        if (parsed != null) {
            return parsed;
        }
        if (code != null && directMessage != null) {
            return "%s - %s".formatted(code, directMessage);
        }
        if (directMessage != null) {
            return directMessage;
        }
        if (code != null) {
            return code;
        }
        return "Unknown AliExpress error";
    }

    private String parseErrorResponseBody(String body) {
        if (body == null || body.isBlank()) {
            return null;
        }
        try {
            JsonNode error = objectMapper.readTree(body).findValue("error_response");
            if (error == null || !error.isObject()) {
                return null;
            }
            String code = text(error, "code");
            String message = text(error, "msg");
            String subMessage = text(error, "sub_msg");
            String requestId = text(error, "request_id");
            String result = firstPresent(join(code, firstPresent(message, subMessage)), message, subMessage);
            if (result == null) {
                return null;
            }
            return requestId == null ? result : "%s (requestId=%s)".formatted(result, requestId);
        } catch (JsonProcessingException exception) {
            return null;
        }
    }

    private static String join(String code, String message) {
        if (code == null) {
            return message;
        }
        return message == null ? code : "%s - %s".formatted(code, message);
    }

    private static String text(JsonNode node, String fieldName) {
        JsonNode value = node.get(fieldName);
        return value == null || value.isNull() || value.asText().isBlank() ? null : value.asText();
    }

    private static String firstPresent(String... values) {
        for (String value : values) {
            if (value != null && !value.isBlank()) {
                return value;
            }
        }
        return null;
    }

    private static String requiredString(String value, String message) {
        if (value == null || value.isBlank()) {
            throw new IllegalStateException(message);
        }
        return value;
    }

    private static String requiredCredential(String value, String name) {
        if (value == null || value.isBlank()) {
            throw new AliExpressApiException("%s is required".formatted(name));
        }
        String resolved = value;
        if (PLACEHOLDER_VALUE.equals(resolved)) {
            throw new AliExpressApiException("%s is not configured; the configured value is still a placeholder".formatted(name));
        }
        return resolved;
    }
}
