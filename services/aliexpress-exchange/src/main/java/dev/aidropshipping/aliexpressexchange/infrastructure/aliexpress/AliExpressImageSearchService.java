package dev.aidropshipping.aliexpressexchange.infrastructure.aliexpress;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.JsonNodeFactory;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.awt.Color;
import java.awt.Graphics2D;
import java.awt.RenderingHints;
import java.awt.image.BufferedImage;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.Base64;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import javax.imageio.IIOImage;
import javax.imageio.ImageIO;
import javax.imageio.ImageWriteParam;
import javax.imageio.ImageWriter;
import javax.imageio.stream.MemoryCacheImageOutputStream;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;

/**
 * Photo search of the AliExpress catalogue. Two methods, merged:
 * <ul>
 * <li>aliexpress.ds.image.searchV2 (param0 JSON with image_base64) matches a single SKU: it returns the variant whose
 * photo looks like ours (skuId in product_detail_url), a similarity score, the warehouse (ship_from) and up to
 * 20 offers. Same input gives the same answer, and it accepts a 1400 px photo.</li>
 * <li>aliexpress.ds.image.search (V1) returns at most 10 listings for a 420 px / 100 KB photo and varies between
 * identical calls, but sometimes finds an offer V2 misses (SOS bracelet: V1 #1, V2 #11).</li>
 * </ul>
 * V2 results come first, by similarity, and V1 adds offers V2 did not return. Prices are listing prices: the caller
 * still has to verify SKU and delivery before choosing one.
 */
@Service
@Slf4j
public class AliExpressImageSearchService {

    static final String METHOD_V2 = "aliexpress.ds.image.searchV2";
    static final String METHOD_V1 = "aliexpress.ds.image.search";
    private static final int[] V1_SIDES = {420, 320, 240, 160};
    private static final int V1_MAX_BYTES = 100_000;
    private static final int[] V2_SIDES = {1400, 1200, 1000, 800};
    private static final int V2_MAX_BYTES = 500_000;
    private static final Pattern SKU_ID = Pattern.compile("(?:skuId=|sku_id%22%3A%22)(\\d{10,20})");
    private static final Pattern PDP_NPI_SKU = Pattern.compile("pdp_npi=[^&]*?(?:%21|!)(\\d{14,20})(?:%21|!)");

    private final AliExpressGateway gateway;

    AliExpressImageSearchService(AliExpressGateway gateway) {
        this.gateway = gateway;
    }

    public Map<String, Object> search(String imageBase64, int count) {
        return search(imageBase64, count, null);
    }

    public Map<String, Object> search(String imageBase64, int count, String sort) {
        if (sort != null && !sort.equals("SALE_PRICE_ASC")) {
            throw new IllegalArgumentException("Unsupported AliExpress image search sort");
        }
        if (imageBase64 == null || imageBase64.length() > 7_000_000) {
            throw new IllegalArgumentException("Image is missing or too large");
        }
        byte[] input;
        try {
            input = Base64.getDecoder().decode(imageBase64);
        } catch (IllegalArgumentException exception) {
            throw new IllegalArgumentException("Invalid base64 image", exception);
        }
        if (input.length == 0 || input.length > 5_000_000) {
            throw new IllegalArgumentException("Image is missing or too large");
        }
        BufferedImage source = readImage(input);
        int limit = Math.min(Math.max(count, 1), 50);
        Map<String, Map<String, Object>> offers = new LinkedHashMap<>();
        List<Map<String, Object>> searches = new ArrayList<>();

        try {
            JsonNode response = gateway.execute(METHOD_V2, Map.of("param0", v2Request(source, limit)));
            List<Map<String, Object>> found = v2Offers(response);
            found.forEach(offer -> offers.putIfAbsent((String) offer.get("productId"), offer));
            searches.add(Map.of("method", METHOD_V2, "count", found.size()));
        } catch (AliExpressApiException exception) {
            log.warn("AliExpress image search V2 failed, falling back to V1: {}", exception.getMessage());
            searches.add(Map.of("method", METHOD_V2, "error", String.valueOf(exception.getMessage())));
        }

        try {
            JsonNode products = gateway.imageSearch(jpeg(source, V1_SIDES, V1_MAX_BYTES), limit, "PL", sort)
                    .path("data").path("products");
            if (!products.isArray()) {
                throw new AliExpressApiException("AliExpress image search returned no product list");
            }
            int added = 0;
            for (JsonNode product : products) {
                Map<String, Object> offer = v1Offer(product);
                if (offer == null) continue;
                Map<String, Object> known = offers.get(offer.get("productId"));
                if (known == null) {
                    offers.put((String) offer.get("productId"), offer);
                    added++;
                } else {
                    // V1 knows the gallery, store, rating and usually the orders of the same listing; V2 keeps its matched SKU.
                    offer.forEach((key, value) -> known.merge(key, value, (current, extra) -> blank(current) ? extra : current));
                }
            }
            searches.add(Map.of("method", METHOD_V1, "count", products.size(), "added", added));
        } catch (AliExpressApiException | AliExpressRateLimitedException exception) {
            if (offers.isEmpty()) throw exception;
            log.warn("AliExpress image search V1 failed, returning V2 results only: {}", exception.getMessage());
            searches.add(Map.of("method", METHOD_V1, "error", String.valueOf(exception.getMessage())));
        }

        List<Map<String, Object>> results = new ArrayList<>(offers.values());
        if (results.size() > limit) results = new ArrayList<>(results.subList(0, limit));
        return Map.of("products", results, "count", results.size(), "shipTo", "PL", "searches", searches,
                "priceNote", "Listing prices are indicative; skuId is the variant whose photo matched (V2). "
                        + "Verify SKU and delivery before purchase");
    }

    private static String v2Request(BufferedImage source, int limit) {
        ObjectNode request = JsonNodeFactory.instance.objectNode();
        request.put("image_base64", Base64.getEncoder().encodeToString(jpeg(source, V2_SIDES, V2_MAX_BYTES)));
        request.put("ship_to", "PL");
        request.put("currency", "USD");
        request.put("language", "EN");
        request.put("product_cnt", limit);
        return request.toString();
    }

    /** {"result":{"ret":true,"data":[...]}}; target_sale_price is in cents ("2300" = 23.00). */
    private static List<Map<String, Object>> v2Offers(JsonNode response) {
        JsonNode result = response == null ? null : response.findValue("result");
        if (result == null || !result.path("ret").asBoolean(false)) {
            throw new AliExpressApiException("AliExpress image search V2 did not succeed: "
                    + (result == null ? "no result" : result.toString().substring(0, Math.min(200, result.toString().length()))));
        }
        JsonNode data = result.path("data");
        if (data.isObject()) data = data.path("data");
        List<Map<String, Object>> offers = new ArrayList<>();
        if (!data.isArray()) return offers;
        for (JsonNode product : data) {
            String id = product.path("product_id").asText("");
            if (!id.matches("\\d{10,18}")) continue;
            String detailUrl = product.path("product_detail_url").asText("");
            Map<String, Object> offer = new LinkedHashMap<>();
            offer.put("productId", id);
            offer.put("skuId", match(SKU_ID, detailUrl));
            offer.put("url", "https://www.aliexpress.com/item/" + id + ".html");
            offer.put("title", product.path("product_title").asText(""));
            offer.put("imageUrl", product.path("product_main_image_url").asText(""));
            offer.put("listingPrice", minorUnits(product.path("target_sale_price").asText("")));
            offer.put("currency", product.path("target_sale_price_currency").asText("USD"));
            offer.put("orders", product.path("latest_volume").asText(""));
            offer.put("shipFrom", product.path("ship_from").asText(""));
            offer.put("similarity", product.path("similarity_score").asText(""));
            offer.put("category", product.path("second_level_category_title").asText(""));
            offer.put("matchedBy", "image-v2");
            offers.add(offer);
        }
        // AliExpress lifts local-warehouse offers above closer photo matches (an LED curtain from PL at 0.43 above the
        // exact lamp at 0.72); the agent looks for the same product, so the photo match decides the order.
        offers.sort(Comparator.comparingDouble(AliExpressImageSearchService::similarity).reversed());
        return offers;
    }

    private static double similarity(Map<String, Object> offer) {
        try {
            return Double.parseDouble(String.valueOf(offer.get("similarity")));
        } catch (NumberFormatException exception) {
            return -1;
        }
    }

    private static Map<String, Object> v1Offer(JsonNode product) {
        String id = product.path("product_id").asText("");
        if (!id.matches("\\d{10,18}")) return null;
        Map<String, Object> offer = new LinkedHashMap<>();
        offer.put("productId", id);
        offer.put("skuId", match(PDP_NPI_SKU, product.path("product_detail_url").asText("")));
        offer.put("url", "https://www.aliexpress.com/item/" + id + ".html");
        offer.put("title", product.path("product_title").asText(""));
        offer.put("imageUrl", product.path("product_main_image_url").asText(""));
        offer.put("listingPrice", product.path("target_sale_price").asText(""));
        offer.put("currency", product.path("target_sale_price_currency").asText("USD"));
        offer.put("orders", product.path("lastest_volume").asText(""));
        offer.put("positiveRate", product.path("evaluate_rate").asText(""));
        offer.put("category", product.path("second_level_category_name").asText(""));
        offer.put("shopUrl", product.path("shop_url").asText(""));
        List<String> gallery = new ArrayList<>();
        JsonNode images = product.path("product_small_image_urls");
        if (images.isObject()) images = images.path("string");
        if (images.isArray()) images.forEach(image -> gallery.add(image.asText()));
        offer.put("galleryImageUrls", gallery);
        offer.put("matchedBy", "image-v1");
        return offer;
    }

    private static boolean blank(Object value) {
        return value == null || value.toString().isBlank();
    }

    private static String match(Pattern pattern, String text) {
        Matcher matcher = pattern.matcher(text);
        return matcher.find() ? matcher.group(1) : "";
    }

    private static String minorUnits(String value) {
        if (!value.matches("\\d+")) return value;
        return new BigDecimal(value).movePointLeft(2).toPlainString();
    }

    private static BufferedImage readImage(byte[] input) {
        try {
            BufferedImage source = ImageIO.read(new ByteArrayInputStream(input));
            if (source == null || (long) source.getWidth() * source.getHeight() > 25_000_000L) {
                throw new IllegalArgumentException("Image format or dimensions are unsupported");
            }
            return source;
        } catch (IOException exception) {
            throw new IllegalArgumentException("Image cannot be read", exception);
        }
    }

    /** First size that fits the byte limit, at JPEG quality 0.8 then 0.6. */
    private static byte[] jpeg(BufferedImage source, int[] sides, int maxBytes) {
        for (int maxSide : sides) {
            double scale = Math.min(1.0, (double) maxSide / Math.max(source.getWidth(), source.getHeight()));
            int width = Math.max(1, (int) Math.round(source.getWidth() * scale));
            int height = Math.max(1, (int) Math.round(source.getHeight() * scale));
            BufferedImage target = new BufferedImage(width, height, BufferedImage.TYPE_INT_RGB);
            Graphics2D graphics = target.createGraphics();
            graphics.setColor(Color.WHITE);
            graphics.fillRect(0, 0, width, height);
            graphics.setRenderingHint(RenderingHints.KEY_INTERPOLATION, RenderingHints.VALUE_INTERPOLATION_BILINEAR);
            graphics.drawImage(source, 0, 0, width, height, null);
            graphics.dispose();
            for (float quality : new float[] {0.8f, 0.6f}) {
                byte[] encoded = encode(target, quality);
                if (encoded.length <= maxBytes) return encoded;
            }
        }
        throw new IllegalArgumentException("Image cannot fit AliExpress %d KB limit".formatted(maxBytes / 1000));
    }

    private static byte[] encode(BufferedImage image, float quality) {
        ImageWriter writer = ImageIO.getImageWritersByFormatName("jpg").next();
        try (ByteArrayOutputStream output = new ByteArrayOutputStream();
             MemoryCacheImageOutputStream stream = new MemoryCacheImageOutputStream(output)) {
            ImageWriteParam param = writer.getDefaultWriteParam();
            param.setCompressionMode(ImageWriteParam.MODE_EXPLICIT);
            param.setCompressionQuality(quality);
            writer.setOutput(stream);
            writer.write(null, new IIOImage(image, null, null), param);
            stream.flush();
            return output.toByteArray();
        } catch (IOException exception) {
            throw new IllegalArgumentException("Image cannot be encoded", exception);
        } finally {
            writer.dispose();
        }
    }
}
