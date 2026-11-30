package dev.aidropshipping.aliexpressexchange.infrastructure.aliexpress;

import com.fasterxml.jackson.databind.JsonNode;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.springframework.stereotype.Service;

/**
 * Keyword search of the AliExpress dropshipping catalogue (aliexpress.ds.text.search).
 * Image search alone misses products whose photos are lifestyle shots; a short English
 * keyword ("electric shoe dryer") finds them. Results are listing candidates for Poland:
 * the caller still has to verify SKU, price and delivery before choosing one.
 */
@Service
public class AliExpressTextSearchService {

    static final String METHOD = "aliexpress.ds.text.search";
    private static final String CURRENCY = "USD";
    private static final Pattern SKU_ID = Pattern.compile("skuId=(\\d{10,20})");

    private final AliExpressGateway gateway;

    AliExpressTextSearchService(AliExpressGateway gateway) {
        this.gateway = gateway;
    }

    public Map<String, Object> search(String keyword, int count) {
        return search(keyword, count, 1);
    }

    /**
     * Next pages follow the same relevance order. sortBy ("orders,desc" etc.) is not exposed: it re-sorts every match
     * of the keyword (over 20 000 for a typical lamp keyword) and pushes the searched product out.
     */
    public Map<String, Object> search(String keyword, int count, int page) {
        String query = keyword == null ? "" : keyword.trim().replaceAll("\\s+", " ");
        if (query.length() < 2 || query.length() > 120) {
            throw new IllegalArgumentException("Keyword must have 2 to 120 characters");
        }
        if (page < 1 || page > 10) {
            throw new IllegalArgumentException("Page must be between 1 and 10");
        }
        int pageSize = Math.min(Math.max(count, 1), 50);
        Map<String, String> params = new LinkedHashMap<>();
        params.put("keyWord", query);
        params.put("local", "en_US");
        params.put("countryCode", "PL");
        params.put("currency", CURRENCY);
        params.put("pageSize", Integer.toString(pageSize));
        params.put("pageIndex", Integer.toString(page));
        JsonNode response = gateway.textSearch(params);
        JsonNode products = productList(response);
        if (products == null) {
            throw new AliExpressApiException("AliExpress text search returned no product list");
        }
        List<Map<String, Object>> results = new ArrayList<>();
        Set<String> seen = new LinkedHashSet<>();
        for (JsonNode product : products) {
            String id = text(product, "itemId", "item_id", "product_id", "productId");
            if (!id.matches("\\d{10,18}") || !seen.add(id)) continue;
            Map<String, Object> item = new LinkedHashMap<>();
            item.put("productId", id);
            item.put("url", "https://www.aliexpress.com/item/" + id + ".html");
            item.put("title", text(product, "title", "product_title", "subject"));
            item.put("imageUrl", absolute(text(product, "itemMainPic", "product_main_image_url", "imageUrl")));
            // targetSalePrice is in the requested currency (USD); salePrice/salePriceCurrency are the seller's (CNY).
            // Pairing targetSalePrice with salePriceCurrency would label a USD amount as CNY.
            String target = text(product, "targetSalePrice", "target_sale_price");
            item.put("listingPrice", target.isBlank() ? text(product, "salePrice", "sale_price") : target);
            item.put("currency", target.isBlank()
                    ? firstNonBlank(text(product, "salePriceCurrency", "sale_price_currency"), CURRENCY)
                    : firstNonBlank(text(product, "targetOriginalPriceCurrency", "target_sale_price_currency"), CURRENCY));
            item.put("orders", text(product, "orders", "lastest_volume", "sales"));
            // score is the star rating (3.3), evaluateRate the share of positive reviews (66.7).
            item.put("rating", text(product, "score"));
            item.put("positiveRate", text(product, "evaluateRate", "evaluate_rate"));
            item.put("skuId", skuId(text(product, "itemUrl", "item_url")));
            results.add(item);
            if (results.size() >= pageSize) break;
        }
        return Map.of("products", results, "count", results.size(), "shipTo", "PL", "keyword", query, "page", page,
                "totalCount", response.findValue("totalCount") == null ? "" : response.findValue("totalCount").asText(),
                "priceNote", "Listing prices are indicative; verify SKU and delivery before purchase");
    }

    /** The product list sits under data.products.selection_search_product; tolerate a flat products array too. */
    private static JsonNode productList(JsonNode response) {
        if (response == null) return null;
        JsonNode nested = response.findValue("selection_search_product");
        if (nested != null && nested.isArray()) return nested;
        JsonNode flat = response.findValue("products");
        if (flat != null && flat.isArray()) return flat;
        return null;
    }

    private static String text(JsonNode node, String... names) {
        for (String name : names) {
            JsonNode value = node.get(name);
            if (value != null && !value.isNull() && !value.asText("").isBlank()) return value.asText().trim();
        }
        return "";
    }

    private static String skuId(String itemUrl) {
        Matcher matcher = SKU_ID.matcher(itemUrl);
        return matcher.find() ? matcher.group(1) : "";
    }

    private static String absolute(String url) {
        return url.startsWith("//") ? "https:" + url : url;
    }

    private static String firstNonBlank(String value, String fallback) {
        return value.isBlank() ? fallback : value;
    }
}
