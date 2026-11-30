package dev.aidropshipping.aliexpressexchange.infrastructure.aliexpress;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.util.Base64;
import java.util.List;
import java.util.Map;
import javax.imageio.ImageIO;
import org.junit.jupiter.api.Test;

class AliExpressImageSearchServiceTest {

    private static final String V1_YOGA = """
            {"data":{"products":[{"product_id":"1005000000000008","product_title":"Yoga wheel", "target_sale_price":"17.15", "target_sale_price_currency":"USD"}]}}
            """;

    // Shapes as returned by the IOP SDK (simplified JSON) for a wall lamp photo.
    // AliExpress listed the weaker match first; the service orders V2 by similarity.
    private static final String V2_LAMP = """
            {"result":{"ret":true,"data":[
              {"latest_volume":"90","ship_from":"FR","product_detail_url":"https://www.aliexpress.com/item/1005000000000003.html?skuId=12000000000000051",
               "target_sale_price":"2140","target_sale_price_currency":"USD","product_title":"Holiday Glow Path Wall Lamp","product_id":"1005000000000003","similarity_score":"0.61"},
              {"latest_volume":"","ship_from":"CN","product_detail_url":"https://www.aliexpress.com/item/1005000000000002.html?skuId=12000000000000011&pdp_ext_f=%7B%22sku_id%22%3A%2212000000000000011%22%7D",
               "target_sale_price":"2300","target_sale_price_currency":"USD","product_title":"Festive LED Wall Garland Decor","product_id":"1005000000000002",
               "product_main_image_url":"https://ae-pic-a1.aliexpress-media.com/kf/S0efb.jpg","second_level_category_title":"Home Decor","similarity_score":"0.7054742574691772"},
              {"product_id":"not-an-id"}
            ]}}
            """;

    private static final String V1_LAMP = """
            {"data":{"total_record_count":2,"products":[
              {"product_id":"1005000000000002","product_title":"Festive LED Wall Garland Decor","target_sale_price":"18.40","target_sale_price_currency":"USD",
               "lastest_volume":"3","evaluate_rate":"100.0%","shop_url":"https://www.aliexpress.com/store/1104","product_small_image_urls":["https://a/1.jpg","https://a/2.jpg"],
               "product_detail_url":"https://www.aliexpress.com/item/1005000000000002.html?pdp_npi=6%40dis%21USD%2124.43%2118.40%21%21%21160.56%21%21%402140%2112000000000000013%21affd%21"},
              {"product_id":"1005000000000005","product_title":"USB Twinkle Color String Light Set","target_sale_price":"4.52","target_sale_price_currency":"USD","lastest_volume":"407",
               "evaluate_rate":"96.4%","product_small_image_urls":["https://a/3.jpg"],
               "product_detail_url":"https://www.aliexpress.com/item/1005000000000005.html?pdp_npi=6%40dis%21USD%214.59%214.52%21%21%2130.43%2129.97%21%402140f890%2112000000000000061%21affd%21"}
            ]}}
            """;

    @Test
    void sendsCompressedPhotoToPolandAndReturnsListingCandidates() throws Exception {
        var gateway = new CapturingGateway(V1_YOGA, "{\"result\":{\"ret\":true,\"data\":[]}}");
        var service = new AliExpressImageSearchService(gateway);

        Map<String, Object> result = service.search(png(900, 700), 30);

        assertThat(gateway.shipTo).isEqualTo("PL");
        assertThat(gateway.count).isEqualTo(30);
        assertThat(gateway.image).isNotEmpty().hasSizeLessThanOrEqualTo(100_000);
        assertThat(ImageIO.read(new java.io.ByteArrayInputStream(gateway.image)).getWidth()).isLessThanOrEqualTo(420);
        assertThat(result.get("shipTo")).isEqualTo("PL");
        assertThat((List<?>) result.get("products")).hasSize(1);
        assertThat(((Map<?, ?>) ((List<?>) result.get("products")).getFirst()).get("productId"))
                .isEqualTo("1005000000000008");
    }

    @Test
    void asksV2WithLargerPhotoForPolandInUsd() throws Exception {
        var gateway = new CapturingGateway(V1_YOGA, V2_LAMP);
        var service = new AliExpressImageSearchService(gateway);

        service.search(png(2400, 1200), 30);

        assertThat(gateway.method).isEqualTo(AliExpressImageSearchService.METHOD_V2);
        JsonNode request = new ObjectMapper().readTree((String) gateway.params.get("param0"));
        assertThat(request.path("ship_to").asText()).isEqualTo("PL");
        assertThat(request.path("currency").asText()).isEqualTo("USD");
        assertThat(request.path("product_cnt").asInt()).isEqualTo(30);
        byte[] v2Image = Base64.getDecoder().decode(request.path("image_base64").asText());
        assertThat(v2Image).hasSizeLessThanOrEqualTo(500_000);
        assertThat(ImageIO.read(new java.io.ByteArrayInputStream(v2Image)).getWidth()).isEqualTo(1400);
    }

    @Test
    @SuppressWarnings("unchecked")
    void putsV2MatchedSkusFirstAndAddsOffersOnlyV1Found() throws Exception {
        var service = new AliExpressImageSearchService(new CapturingGateway(V1_LAMP, V2_LAMP));

        Map<String, Object> result = service.search(png(300, 600), 30);

        List<Map<String, Object>> products = (List<Map<String, Object>>) result.get("products");
        assertThat(products).extracting(p -> p.get("productId"))
                .containsExactly("1005000000000002", "1005000000000003", "1005000000000005");
        Map<String, Object> lamp = products.getFirst();
        assertThat(lamp).containsEntry("skuId", "12000000000000011")
                .containsEntry("url", "https://www.aliexpress.com/item/1005000000000002.html")
                .containsEntry("listingPrice", "23.00").containsEntry("currency", "USD")
                .containsEntry("shipFrom", "CN").containsEntry("similarity", "0.7054742574691772")
                .containsEntry("matchedBy", "image-v2")
                // V2 had no orders for this listing; V1 fills them in, with its gallery and store.
                .containsEntry("orders", "3").containsEntry("positiveRate", "100.0%")
                .containsEntry("shopUrl", "https://www.aliexpress.com/store/1104");
        assertThat((List<String>) lamp.get("galleryImageUrls")).containsExactly("https://a/1.jpg", "https://a/2.jpg");
        assertThat(products.get(1)).containsEntry("shipFrom", "FR").containsEntry("orders", "90").containsEntry("listingPrice", "21.40");
        assertThat(products.get(2)).containsEntry("matchedBy", "image-v1").containsEntry("skuId", "12000000000000061")
                .containsEntry("orders", "407");
        assertThat((List<Map<String, Object>>) result.get("searches")).extracting(s -> s.get("method"))
                .containsExactly(AliExpressImageSearchService.METHOD_V2, AliExpressImageSearchService.METHOD_V1);
    }

    @Test
    @SuppressWarnings("unchecked")
    void fallsBackToV1WhenV2IsRejected() throws Exception {
        var gateway = new CapturingGateway(V1_LAMP, null);
        gateway.v2Failure = new AliExpressApiException("AliExpress API rejected request: InsufficientPermission");
        var service = new AliExpressImageSearchService(gateway);

        Map<String, Object> result = service.search(png(300, 600), 30);

        assertThat((List<Map<String, Object>>) result.get("products")).extracting(p -> p.get("matchedBy"))
                .containsOnly("image-v1").hasSize(2);
        assertThat((List<Map<String, Object>>) result.get("searches")).first().satisfies(s -> assertThat(s).containsKey("error"));
    }

    @Test
    void treatsV2WithoutRetAsFailureAndKeepsV1() throws Exception {
        var service = new AliExpressImageSearchService(new CapturingGateway(V1_YOGA, "{\"result\":{}}"));

        Map<String, Object> result = service.search(png(300, 600), 30);

        assertThat((List<?>) result.get("products")).hasSize(1);
    }

    @Test
    @SuppressWarnings("unchecked")
    void returnsV2ResultsWhenV1Fails() throws Exception {
        var gateway = new CapturingGateway(null, V2_LAMP);
        gateway.v1Failure = new AliExpressRateLimitedException("AliExpress API rate limit exceeded");
        var service = new AliExpressImageSearchService(gateway);

        Map<String, Object> result = service.search(png(300, 600), 30);

        assertThat((List<Map<String, Object>>) result.get("products")).hasSize(2);
    }

    @Test
    void failsWhenBothSearchesFail() throws Exception {
        var gateway = new CapturingGateway(null, null);
        gateway.v2Failure = new AliExpressApiException("V2 down");
        gateway.v1Failure = new AliExpressApiException("V1 down");
        var service = new AliExpressImageSearchService(gateway);
        String image = png(300, 600);

        assertThatThrownBy(() -> service.search(image, 30)).isInstanceOf(AliExpressApiException.class).hasMessage("V1 down");
    }

    @Test
    void propagatesRateLimitOfV2SoTheCallerRetries() throws Exception {
        var gateway = new CapturingGateway(V1_YOGA, null);
        gateway.v2Failure = new AliExpressRateLimitedException("AliExpress API rate limit exceeded");
        var service = new AliExpressImageSearchService(gateway);
        String image = png(300, 600);

        assertThatThrownBy(() -> service.search(image, 30)).isInstanceOf(AliExpressRateLimitedException.class);
        assertThat(gateway.image).isNull();
    }

    @Test
    void rejectsNonImageInputBeforeCallingGateway() {
        var gateway = new CapturingGateway(V1_YOGA, V2_LAMP);
        var service = new AliExpressImageSearchService(gateway);
        assertThatThrownBy(() -> service.search(Base64.getEncoder().encodeToString("invalid".getBytes()), 30))
                .isInstanceOf(IllegalArgumentException.class);
        assertThat(gateway.image).isNull();
        assertThat(gateway.method).isNull();
    }

    @Test
    void acceptsWebpReturnedByAliExpressPhotoCdn() throws IOException {
        var gateway = new CapturingGateway(V1_YOGA, V2_LAMP);
        var service = new AliExpressImageSearchService(gateway);
        byte[] webp;
        try (var stream = getClass().getResourceAsStream("/image-search-sample.webp")) {
            assertThat(stream).isNotNull();
            webp = stream.readAllBytes();
        }

        service.search(Base64.getEncoder().encodeToString(webp), 10);

        assertThat(gateway.image).isNotEmpty();
        assertThat(ImageIO.read(new java.io.ByteArrayInputStream(gateway.image))).isNotNull();
    }

    @Test
    void passesCheapSortAndRejectsUnknownSort() throws IOException {
        var gateway = new CapturingGateway(V1_YOGA, V2_LAMP);
        var service = new AliExpressImageSearchService(gateway);
        String encoded = png(20, 20);

        service.search(encoded, 30, "SALE_PRICE_ASC");

        assertThat(gateway.sort).isEqualTo("SALE_PRICE_ASC");
        assertThatThrownBy(() -> service.search(encoded, 30, "UNKNOWN"))
                .isInstanceOf(IllegalArgumentException.class);
    }

    private static String png(int width, int height) throws IOException {
        var image = new BufferedImage(width, height, BufferedImage.TYPE_INT_RGB);
        var output = new ByteArrayOutputStream();
        ImageIO.write(image, "png", output);
        return Base64.getEncoder().encodeToString(output.toByteArray());
    }

    private static class CapturingGateway implements AliExpressGateway {
        private final String v1Body;
        private final String v2Body;
        RuntimeException v1Failure;
        RuntimeException v2Failure;
        String method;
        Map<String, ?> params;
        byte[] image;
        int count;
        String shipTo;
        String sort;

        CapturingGateway(String v1Body, String v2Body) {
            this.v1Body = v1Body;
            this.v2Body = v2Body;
        }

        @Override
        public JsonNode execute(String method, Map<String, ?> businessParams) {
            this.method = method;
            this.params = businessParams;
            if (v2Failure != null) throw v2Failure;
            return json(v2Body);
        }

        @Override
        public JsonNode imageSearch(byte[] bytes, int productCount, String country) {
            image = bytes;
            count = productCount;
            shipTo = country;
            if (v1Failure != null) throw v1Failure;
            return json(v1Body);
        }

        @Override
        public JsonNode imageSearch(byte[] bytes, int productCount, String country, String requestedSort) {
            sort = requestedSort;
            return imageSearch(bytes, productCount, country);
        }

        private static JsonNode json(String body) {
            try {
                return new ObjectMapper().readTree(body);
            } catch (Exception exception) {
                throw new RuntimeException(exception);
            }
        }
    }
}
