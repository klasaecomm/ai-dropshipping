package dev.aidropshipping.metaadsexchange.meta.application;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import dev.aidropshipping.metaadsexchange.web.dto.MetaBusinessDiscoveryRequest;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

@Service
@RequiredArgsConstructor
public class MetaBusinessDiscoveryService {

    private static final int LIMIT = 100;

    private final MetaGraphApiClient graphApiClient;
    private final ObjectMapper objectMapper;

    public Map<String, Object> discover(MetaBusinessDiscoveryRequest request) {
        String accessToken = requireText(request != null ? request.accessToken() : null, "accessToken");
        Map<String, Object> response = new LinkedHashMap<>();
        List<Map<String, Object>> partialErrors = new ArrayList<>();

        response.put("user", map(safeNode(partialErrors, "user", () ->
                graphApiClient.get("/me", accessToken, Map.of("fields", "id,name")))));

        List<Map<String, Object>> businesses = data(safeNode(partialErrors, "businesses", () ->
                graphApiClient.get("/me/businesses", accessToken, query("id,name,verification_status"))));
        response.put("businesses", businesses);

        Map<String, Map<String, Object>> adAccounts = keyedItems();
        Map<String, Map<String, Object>> pages = keyedItems();
        Map<String, Map<String, Object>> pixels = keyedItems();
        Map<String, Map<String, Object>> catalogs = keyedItems();

        putAll(adAccounts, withSource(data(safeNode(partialErrors, "user_ad_accounts", () ->
                graphApiClient.get("/me/adaccounts", accessToken, query("id,name,account_id,account_status,currency,timezone_name,business")))), null, "user_adaccounts"));
        putAll(pages, withSource(data(safeNode(partialErrors, "user_pages", () ->
                graphApiClient.get("/me/accounts", accessToken, query("id,name")))), null, "user_accounts"));

        for (Map<String, Object> business : businesses) {
            String businessId = text(business.get("id"));
            if (!hasText(businessId)) {
                continue;
            }
            String businessName = text(business.get("name"));
            putAll(adAccounts, withSource(data(safeNode(partialErrors, "business_owned_ad_accounts:" + businessId, () ->
                    graphApiClient.get("/" + businessId + "/owned_ad_accounts", accessToken, query("id,name,account_id,account_status,currency,timezone_name,business")))), businessId, "owned_ad_accounts"));
            putAll(adAccounts, withSource(data(safeNode(partialErrors, "business_client_ad_accounts:" + businessId, () ->
                    graphApiClient.get("/" + businessId + "/client_ad_accounts", accessToken, query("id,name,account_id,account_status,currency,timezone_name,business")))), businessId, "client_ad_accounts"));
            putAll(pages, withBusinessName(withSource(data(safeNode(partialErrors, "business_owned_pages:" + businessId, () ->
                    graphApiClient.get("/" + businessId + "/owned_pages", accessToken, query("id,name")))), businessId, "owned_pages"), businessName));
            putAll(pages, withBusinessName(withSource(data(safeNode(partialErrors, "business_client_pages:" + businessId, () ->
                    graphApiClient.get("/" + businessId + "/client_pages", accessToken, query("id,name")))), businessId, "client_pages"), businessName));
            putAll(pixels, withBusinessName(withSource(data(safeNode(partialErrors, "business_owned_pixels:" + businessId, () ->
                    graphApiClient.get("/" + businessId + "/owned_pixels", accessToken, query("id,name")))), businessId, "owned_pixels"), businessName));
            putAll(catalogs, withBusinessName(withSource(data(safeNode(partialErrors, "business_owned_product_catalogs:" + businessId, () ->
                    graphApiClient.get("/" + businessId + "/owned_product_catalogs", accessToken, query("id,name,vertical")))), businessId, "owned_product_catalogs"), businessName));
            putAll(catalogs, withBusinessName(withSource(data(safeNode(partialErrors, "business_client_product_catalogs:" + businessId, () ->
                    graphApiClient.get("/" + businessId + "/client_product_catalogs", accessToken, query("id,name,vertical")))), businessId, "client_product_catalogs"), businessName));
        }

        response.put("adAccounts", new ArrayList<>(adAccounts.values()));
        response.put("pages", new ArrayList<>(pages.values()));
        response.put("pixels", new ArrayList<>(pixels.values()));
        response.put("catalogs", new ArrayList<>(catalogs.values()));
        response.put("partialErrors", partialErrors);
        return response;
    }

    private static Map<String, Object> query(String fields) {
        return Map.of("fields", fields, "limit", LIMIT);
    }

    private JsonNode safeNode(List<Map<String, Object>> partialErrors, String scope, GraphCall call) {
        try {
            String payload = call.execute();
            return objectMapper.readTree(payload);
        } catch (Exception exception) {
            partialErrors.add(Map.of(
                    "scope", scope,
                    "message", exception.getMessage() != null ? exception.getMessage() : exception.getClass().getSimpleName()
            ));
            return objectMapper.createObjectNode();
        }
    }

    private List<Map<String, Object>> data(JsonNode node) {
        JsonNode data = node.get("data");
        if (data == null || !data.isArray()) {
            return List.of();
        }
        List<Map<String, Object>> result = new ArrayList<>();
        for (JsonNode item : data) {
            result.add(map(item));
        }
        return result;
    }

    private Map<String, Object> map(JsonNode node) {
        Map<String, Object> result = new LinkedHashMap<>();
        node.fields().forEachRemaining(entry -> result.put(entry.getKey(), objectMapper.convertValue(entry.getValue(), Object.class)));
        if (hasText(text(result.get("account_id")))) {
            result.putIfAbsent("metaAccountId", "act_" + text(result.get("account_id")));
        } else if (hasText(text(result.get("id"))) && text(result.get("id")).startsWith("act_")) {
            result.putIfAbsent("metaAccountId", text(result.get("id")));
        }
        if (result.containsKey("timezone_name")) {
            result.put("timezoneName", result.get("timezone_name"));
        }
        if (result.containsKey("account_status")) {
            result.put("accountStatus", result.get("account_status"));
        }
        return result;
    }

    private static List<Map<String, Object>> withSource(List<Map<String, Object>> items, String businessId, String source) {
        return items.stream()
                .map(item -> {
                    Map<String, Object> copy = new LinkedHashMap<>(item);
                    if (hasText(businessId)) {
                        copy.putIfAbsent("businessId", businessId);
                    }
                    copy.put("source", source);
                    return copy;
                })
                .toList();
    }

    private static List<Map<String, Object>> withBusinessName(List<Map<String, Object>> items, String businessName) {
        return items.stream()
                .map(item -> {
                    Map<String, Object> copy = new LinkedHashMap<>(item);
                    if (hasText(businessName)) {
                        copy.putIfAbsent("businessName", businessName);
                    }
                    return copy;
                })
                .toList();
    }

    private static void putAll(Map<String, Map<String, Object>> target, List<Map<String, Object>> items) {
        for (Map<String, Object> item : items) {
            String key = text(item.get("id"));
            if (!hasText(key)) {
                key = text(item.get("metaAccountId"));
            }
            if (hasText(key)) {
                target.putIfAbsent(key, item);
            }
        }
    }

    private static Map<String, Map<String, Object>> keyedItems() {
        return new LinkedHashMap<>();
    }

    private static String requireText(String value, String fieldName) {
        if (!hasText(value)) {
            throw new IllegalArgumentException(fieldName + " is required");
        }
        return value.trim();
    }

    private static boolean hasText(String value) {
        return value != null && !value.isBlank();
    }

    private static String text(Object value) {
        return value == null ? null : String.valueOf(value);
    }

    @FunctionalInterface
    private interface GraphCall {
        String execute() throws Exception;
    }
}
