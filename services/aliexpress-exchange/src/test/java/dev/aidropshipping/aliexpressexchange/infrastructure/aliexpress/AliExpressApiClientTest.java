package dev.aidropshipping.aliexpressexchange.infrastructure.aliexpress;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.global.iop.api.BaseGopRequest;
import com.global.iop.api.IopClient;
import com.global.iop.api.IopRequest;
import com.global.iop.api.IopResponse;
import com.global.iop.domain.Protocol;
import com.global.iop.util.ApiException;
import java.util.Map;
import org.junit.jupiter.api.Test;

class AliExpressApiClientTest {

    private final ObjectMapper objectMapper = new ObjectMapper();

    @Test
    void searchesByImageWithExistingTokenAndDeliveryToPoland() {
        CapturingIopClient sdkClient = new CapturingIopClient("{\"data\":{\"products\":[]}}");
        AliExpressApiClient client = new AliExpressApiClient(
                sdkClient, properties("app-key", "app-secret"), objectMapper, () -> "access-token");

        client.imageSearch(new byte[] {1, 2, 3}, 30, "PL");

        assertThat(sdkClient.request.getApiName()).isEqualTo("aliexpress.ds.image.search");
        assertThat(sdkClient.request.getApiParams()).containsEntry("shpt_to", "PL")
                .containsEntry("product_cnt", "30").doesNotContainKey("sort");
        assertThat(sdkClient.request.getFileParams()).containsKey("image_file_bytes");
        assertThat(sdkClient.accessToken).isEqualTo("access-token");
        assertThat(sdkClient.protocol).isEqualTo(Protocol.TOP);
    }

    @Test
    void treatsKeywordSearchCode00AsSuccessButRejectsRealErrors() {
        String body = "{\"aliexpress_ds_text_search_response\":{\"code\":\"00\",\"data\":{\"products\":{\"selection_search_product\":[]}}}}";
        CapturingIopClient ok = new CapturingIopClient(body, "00");
        AliExpressApiClient client = new AliExpressApiClient(ok, properties("app-key", "app-secret"), objectMapper, () -> "access-token");

        JsonNode response = client.textSearch(Map.of("keyWord", "shoe dryer", "countryCode", "PL"));

        assertThat(ok.request.getApiName()).isEqualTo("aliexpress.ds.text.search");
        assertThat(ok.request.getApiParams()).containsEntry("keyWord", "shoe dryer").containsEntry("countryCode", "PL");
        assertThat(response.findValue("selection_search_product").isArray()).isTrue();
        AliExpressApiClient rejecting = new AliExpressApiClient(new CapturingIopClient("{}", "MissingParameter"),
                properties("app-key", "app-secret"), objectMapper, () -> "access-token");
        assertThatThrownBy(() -> rejecting.textSearch(Map.of("keyWord", "x")))
                .isInstanceOf(AliExpressApiException.class).hasMessageContaining("text search rejected");
    }

    @Test
    void sortsImageResultsByCatalogPriceWhenRequested() {
        CapturingIopClient sdkClient = new CapturingIopClient("{\"data\":{\"products\":[]}}");
        AliExpressApiClient client = new AliExpressApiClient(
                sdkClient, properties("app-key", "app-secret"), objectMapper, () -> "access-token");

        client.imageSearch(new byte[] {1, 2, 3}, 30, "PL", "SALE_PRICE_ASC");

        assertThat(sdkClient.request.getApiParams()).containsEntry("sort", "SALE_PRICE_ASC")
                .containsEntry("shpt_to", "PL");
    }

    @Test
    void executesRequestsThroughAliExpressSdkClient() {
        CapturingIopClient sdkClient = new CapturingIopClient("""
                {
                  "aliexpress_trade_ds_order_get_response": {
                    "result": {
                      "order_status": "WAIT_SELLER_SEND_GOODS"
                    }
                  }
                }
                """);
        AliExpressApiClient client = new AliExpressApiClient(
                sdkClient,
                properties("app-key", "app-secret"),
                objectMapper,
                () -> "access-token"
        );

        JsonNode response = client.execute(
                "aliexpress.trade.ds.order.get",
                Map.of("single_order_query", Map.of("order_id", "123"))
        );

        assertThat(response.findValue("order_status").asText()).isEqualTo("WAIT_SELLER_SEND_GOODS");
        assertThat(sdkClient.request.getApiName()).isEqualTo("aliexpress.trade.ds.order.get");
        assertThat(sdkClient.request.getApiParams())
                .containsEntry("single_order_query", "{\"order_id\":\"123\"}");
        assertThat(sdkClient.accessToken).isEqualTo("access-token");
        assertThat(sdkClient.protocol).isEqualTo(Protocol.TOP);
    }

    @Test
    void normalizesLegacySyncBaseUrlForSdkClient() {
        assertThat(AliExpressApiClient.normalizeServerUrl("https://api-sg.aliexpress.com/sync"))
                .isEqualTo("https://api-sg.aliexpress.com");
        assertThat(AliExpressApiClient.normalizeServerUrl("https://api-sg.aliexpress.com/"))
                .isEqualTo("https://api-sg.aliexpress.com");
    }

    @Test
    void rejectsPlaceholderCredentialsBeforeCallingAliExpress() {
        CapturingIopClient sdkClient = new CapturingIopClient("{}");
        AliExpressApiClient client = new AliExpressApiClient(
                sdkClient,
                properties("change-me", "app-secret"),
                objectMapper,
                () -> "access-token"
        );

        assertThatThrownBy(() -> client.execute("aliexpress.ds.product.get", Map.of("product_id", "1005000000000001")))
                .isInstanceOf(AliExpressApiException.class)
                .hasMessage("AliExpress app key is not configured; the configured value is still a placeholder");
        assertThat(sdkClient.request).isNull();
    }

    @Test
    void exposesAliExpressErrorBodyWhenSdkErrorMessageIsEmpty() {
        CapturingIopClient sdkClient = new CapturingIopClient("""
                {
                  "error_response": {
                    "type": "ISV",
                    "code": "InvalidAppKey",
                    "msg": "The specified App Key is invalid",
                    "request_id": "abc-123"
                  }
                }
                """, "InvalidAppKey");
        AliExpressApiClient client = new AliExpressApiClient(
                sdkClient,
                properties("app-key", "app-secret"),
                objectMapper,
                () -> "access-token"
        );

        assertThatThrownBy(() -> client.execute("aliexpress.ds.product.get", Map.of("product_id", "1005000000000001")))
                .isInstanceOf(AliExpressApiException.class)
                .hasMessage("AliExpress API rejected request: InvalidAppKey - The specified App Key is invalid (requestId=abc-123)");
    }

    private AliExpressApiProperties properties(String appKey, String appSecret) {
        return new AliExpressApiProperties(
                "https://api-sg.aliexpress.com/sync",
                appKey,
                appSecret,
                "",
                "",
                86400,
                172800,
                "json",
                "2.0",
                "sha256"
        );
    }

    private static class CapturingIopClient implements IopClient {

        private final String responseBody;
        private final String errorCode;
        private IopRequest request;
        private String accessToken;
        private Protocol protocol;

        private CapturingIopClient(String responseBody) {
            this(responseBody, null);
        }

        private CapturingIopClient(String responseBody, String errorCode) {
            this.responseBody = responseBody;
            this.errorCode = errorCode;
        }

        @Override
        public IopResponse execute(IopRequest request, String accessToken, Protocol protocol) {
            this.request = request;
            this.accessToken = accessToken;
            this.protocol = protocol;
            IopResponse response = new IopResponse();
            response.setGopResponseBody(responseBody);
            response.setGopErrorCode(errorCode);
            return response;
        }

        @Override
        public <T extends IopResponse> T execute(BaseGopRequest<T> request) throws ApiException {
            throw new UnsupportedOperationException();
        }

        @Override
        public <T extends IopResponse> T execute(BaseGopRequest<T> request, String accessToken) throws ApiException {
            throw new UnsupportedOperationException();
        }

        @Override
        public <T extends IopResponse> T execute(
                BaseGopRequest<T> request,
                String accessToken,
                Protocol protocol
        ) throws ApiException {
            throw new UnsupportedOperationException();
        }

        @Override
        public <T extends IopResponse> T execute(BaseGopRequest<T> request, Protocol protocol) throws ApiException {
            throw new UnsupportedOperationException();
        }

        @Override
        public IopResponse execute(IopRequest request) throws ApiException {
            throw new UnsupportedOperationException();
        }

        @Override
        public IopResponse execute(IopRequest request, String accessToken) throws ApiException {
            throw new UnsupportedOperationException();
        }

        @Override
        public IopResponse execute(IopRequest request, Protocol protocol) throws ApiException {
            throw new UnsupportedOperationException();
        }
    }
}
