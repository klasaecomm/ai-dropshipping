package dev.aidropshipping.aliexpressexchange.infrastructure.aliexpress;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;

class AliExpressTextSearchServiceTest {

    @Test
    @SuppressWarnings("unchecked")
    void searchesKeywordForPolandAndReturnsListingCandidatesWithOrdersAndRating() {
        var gateway = new CapturingGateway("""
                {"aliexpress_ds_text_search_response":{"data":{"pageIndex":1,"pageSize":20,"totalCount":2,"products":{"selection_search_product":[
                  {"itemId":"1005006111111111","title":"Electric Shoe Dryer","itemMainPic":"//ae01.alicdn.com/kf/dryer.jpg","targetSalePrice":"12.40","salePriceCurrency":"USD","orders":"3200","evaluateRate":"96.5%"},
                  {"itemId":"1005006111111111","title":"duplicate"},
                  {"itemId":"x","title":"invalid id"}
                ]}}}}
                """);
        var service = new AliExpressTextSearchService(gateway);

        Map<String, Object> result = service.search("  electric   shoe dryer ", 20);

        assertThat(gateway.method).isEqualTo("aliexpress.ds.text.search");
        assertThat((Map<String, Object>) (Map<String, ?>) gateway.params).containsEntry("keyWord", "electric shoe dryer").containsEntry("countryCode", "PL")
                .containsEntry("currency", "USD").containsEntry("local", "en_US").containsEntry("pageSize", "20").containsEntry("pageIndex", "1");
        List<?> products = (List<?>) result.get("products");
        assertThat(products).hasSize(1);
        assertThat((Map<String, Object>) products.getFirst()).containsEntry("productId", "1005006111111111")
                .containsEntry("url", "https://www.aliexpress.com/item/1005006111111111.html")
                .containsEntry("imageUrl", "https://ae01.alicdn.com/kf/dryer.jpg")
                .containsEntry("listingPrice", "12.40").containsEntry("orders", "3200").containsEntry("positiveRate", "96.5%");
        assertThat(result).containsEntry("shipTo", "PL").containsEntry("keyword", "electric shoe dryer").containsEntry("page", 1)
                .containsEntry("totalCount", "2");
    }

    @Test
    @SuppressWarnings("unchecked")
    void labelsTargetPriceWithRequestedCurrencyAndReadsStarsAndSku() {
        // API item: targetSalePrice is USD although salePriceCurrency says CNY.
        var gateway = new CapturingGateway("""
                {"code":"00","data":{"pageIndex":2,"totalCount":21709,"products":{"selection_search_product":[
                  {"originalPrice":"101.48","originalPriceCurrency":"CNY","salePrice":"101.47","title":"Holiday Glow Path Wall Lamp","score":"3.3",
                   "itemId":"1005000000000006","targetSalePrice":"15.30","targetOriginalPriceCurrency":"USD","evaluateRate":"66.7","orders":"34",
                   "itemUrl":"//www.aliexpress.com/item/1005000000000006.html?skuId=12000000000000031&pdp_ext_f=x","salePriceCurrency":"CNY"},
                  {"itemId":"1005000000000009","title":"seller price only","salePrice":"132.31","salePriceCurrency":"CNY"}
                ]}}}
                """);
        var service = new AliExpressTextSearchService(gateway);

        Map<String, Object> result = service.search("holiday glow path wall lamp", 20, 2);

        assertThat((Map<String, Object>) (Map<String, ?>) gateway.params).containsEntry("pageIndex", "2");
        List<Map<String, Object>> products = (List<Map<String, Object>>) result.get("products");
        assertThat(products.getFirst()).containsEntry("listingPrice", "15.30").containsEntry("currency", "USD")
                .containsEntry("rating", "3.3").containsEntry("positiveRate", "66.7").containsEntry("skuId", "12000000000000031");
        assertThat(products.get(1)).containsEntry("listingPrice", "132.31").containsEntry("currency", "CNY");
        assertThat(result).containsEntry("page", 2).containsEntry("totalCount", "21709");
    }

    @Test
    void rejectsPageOutsideRange() {
        var service = new AliExpressTextSearchService(new CapturingGateway("{}"));
        assertThatThrownBy(() -> service.search("shoe dryer", 10, 0)).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> service.search("shoe dryer", 10, 11)).isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    void rejectsEmptyOrOverlongKeywordBeforeCallingAliExpress() {
        var gateway = new CapturingGateway("{}");
        var service = new AliExpressTextSearchService(gateway);
        assertThatThrownBy(() -> service.search(" ", 20)).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> service.search("x".repeat(121), 20)).isInstanceOf(IllegalArgumentException.class);
        assertThat(gateway.method).isNull();
    }

    @Test
    void failsLoudlyWhenAliExpressReturnsNoProductList() {
        var service = new AliExpressTextSearchService(new CapturingGateway("""
                {"aliexpress_ds_text_search_response":{"code":"0","data":{"totalCount":0}}}
                """));
        assertThatThrownBy(() -> service.search("shoe dryer", 10)).isInstanceOf(AliExpressApiException.class);
    }

    private static class CapturingGateway implements AliExpressGateway {
        private final String body;
        String method;
        Map<String, ?> params;

        CapturingGateway(String body) {
            this.body = body;
        }

        @Override
        public JsonNode execute(String method, Map<String, ?> businessParams) {
            throw new UnsupportedOperationException("text search must use textSearch()");
        }

        @Override
        public JsonNode textSearch(Map<String, String> businessParams) {
            this.method = AliExpressTextSearchService.METHOD;
            this.params = businessParams;
            try {
                return new ObjectMapper().readTree(body);
            } catch (Exception exception) {
                throw new RuntimeException(exception);
            }
        }
    }
}
