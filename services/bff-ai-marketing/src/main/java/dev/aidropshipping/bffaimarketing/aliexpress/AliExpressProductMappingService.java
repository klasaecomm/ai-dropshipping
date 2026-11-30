package dev.aidropshipping.bffaimarketing.aliexpress;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import lombok.RequiredArgsConstructor;
import org.springframework.core.ParameterizedTypeReference;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

@Service
@RequiredArgsConstructor
class AliExpressProductMappingService {

    private static final ParameterizedTypeReference<Map<String, Object>> MAP_RESPONSE =
            new ParameterizedTypeReference<>() {
            };
    private static final ParameterizedTypeReference<List<Map<String, Object>>> LIST_RESPONSE =
            new ParameterizedTypeReference<>() {
            };
    private static final Pattern PRODUCT_ID_PATTERN = Pattern.compile("(?:productId=|product_id=|/item/|/i/)?(100500\\d+|\\d{8,})");
    private static final Pattern SKU_ID_PATTERN = Pattern.compile("(?:skuId|sku_id|skuAttr|sku_attr)=([^&#]+)");

    private final AliExpressExchangeClient client;

    Map<String, Object> addMapping(
            String authorization,
            AliExpressBffController.ProductMappingRequest request
    ) {
        String localProductId = request.localProductId().trim();
        String productId = normalizeProductId(request.aliExpressProductId());
        String skuId = request.aliExpressSkuId().trim();
        validateSource(authorization, productId, skuId);

        Optional<Map<String, Object>> existing = strategy(authorization, localProductId);
        List<Map<String, Object>> sources = existing.map(this::sources).orElseGet(List::of);
        String type = sources.isEmpty() ? "PRIMARY" : "BACKUP";
        int priority = sources.stream()
                .mapToInt(source -> intValue(source.get("priority")).orElse(0))
                .max()
                .orElse(0) + 1;

        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("type", type);
        payload.put("priority", priority);
        payload.put("aliExpressProductId", productId);
        payload.put("aliExpressSkuId", skuId);
        payload.put("enabled", true);

        Map<String, Object> saved = client.post(
                authorization,
                "/api/aliexpress/product-sourcing/%s/sources".formatted(localProductId),
                payload,
                MAP_RESPONSE
        );
        return withLocalProductId(saved, localProductId);
    }

    Map<String, Object> updateMapping(
            String authorization,
            long sourceId,
            AliExpressBffController.ProductMappingPatchRequest request
    ) {
        StrategyAndSource owner = requireSourceOwner(authorization, sourceId);
        Map<String, Object> source = new LinkedHashMap<>(owner.source());

        String productId = request.aliExpressProductId() == null
                ? stringValue(source.get("aliExpressProductId"))
                : normalizeProductId(request.aliExpressProductId());
        String skuId = request.aliExpressSkuId() == null
                ? stringValue(source.get("aliExpressSkuId"))
                : request.aliExpressSkuId().trim();
        if (request.aliExpressProductId() != null || request.aliExpressSkuId() != null) {
            validateSource(authorization, productId, skuId);
        }

        source.put("aliExpressProductId", productId);
        source.put("aliExpressSkuId", skuId);
        putIfPresent(source, "logisticsServiceName", request.logisticsServiceName());
        if (request.enabled() != null) {
            source.put("enabled", request.enabled());
        }

        Map<String, Object> saved = client.patch(
                authorization,
                "/api/aliexpress/product-sourcing/%s/sources/%d".formatted(owner.localProductId(), sourceId),
                toSourcePayload(source),
                MAP_RESPONSE
        );

        if (request.priority() != null) {
            Map<String, Object> reordered = reorder(
                    authorization,
                    owner.localProductId(),
                    owner.sources(),
                    sourceId,
                    request.priority()
            );
            return findSource(reordered, sourceId)
                    .map(value -> withLocalProductId(value, owner.localProductId()))
                    .orElseGet(() -> withLocalProductId(saved, owner.localProductId()));
        }

        return withLocalProductId(saved, owner.localProductId());
    }

    Map<String, Object> deleteMapping(String authorization, long sourceId) {
        StrategyAndSource owner = requireSourceOwner(authorization, sourceId);
        if (owner.sources().size() == 1) {
            throw new AliExpressBffValidationException(
                    HttpStatus.UNPROCESSABLE_ENTITY,
                    "sourceId",
                    "Cannot delete the last AliExpress auction for product"
            );
        }

        if (!"PRIMARY".equals(stringValue(owner.source().get("type")))) {
            client.delete(
                    authorization,
                    "/api/aliexpress/product-sourcing/%s/sources/%d".formatted(owner.localProductId(), sourceId),
                    MAP_RESPONSE
            );
            return Map.of(
                    "status", "DELETED",
                    "localProductId", owner.localProductId(),
                    "sourceId", sourceId
            );
        }

        List<Map<String, Object>> promoted = owner.sources().stream()
                .filter(source -> longValue(source.get("sourceId")).orElse(-1L) != sourceId)
                .sorted(Comparator.comparingInt(source -> intValue(source.get("priority")).orElse(Integer.MAX_VALUE)))
                .map(source -> (Map<String, Object>) new LinkedHashMap<>(source))
                .toList();
        for (int index = 0; index < promoted.size(); index++) {
            promoted.get(index).put("type", index == 0 ? "PRIMARY" : "BACKUP");
            promoted.get(index).put("priority", index + 1);
        }

        client.put(
                authorization,
                "/api/aliexpress/product-sourcing/%s".formatted(owner.localProductId()),
                Map.of("sources", promoted.stream().map(this::toSourcePayload).toList()),
                MAP_RESPONSE
        );
        return Map.of(
                "status", "DELETED",
                "localProductId", owner.localProductId(),
                "sourceId", sourceId,
                "primaryPromoted", true
        );
    }

    AliExpressBffController.ProductLookupResponse lookup(String authorization, String urlOrProductId) {
        String productId = normalizeProductId(urlOrProductId);
        Map<String, Object> variantsResponse = client.get(
                authorization,
                "/api/aliexpress/products/%s/variants".formatted(productId),
                MAP_RESPONSE
        );
        List<Map<String, Object>> variants = variants(variantsResponse);
        String defaultSkuId = Optional.ofNullable(extractSkuId(urlOrProductId))
                .orElseGet(() -> variants.stream()
                        .map(variant -> stringValue(variant.get("skuId")))
                        .filter(value -> value != null && !value.isBlank())
                        .findFirst()
                        .orElse(null));
        return new AliExpressBffController.ProductLookupResponse(
                productId,
                defaultSkuId,
                variants
        );
    }

    private Map<String, Object> reorder(
            String authorization,
            String localProductId,
            List<Map<String, Object>> sources,
            long sourceId,
            int requestedPriority
    ) {
        List<Map<String, Object>> sorted = new ArrayList<>(sources.stream()
                .sorted(Comparator.comparingInt(source -> intValue(source.get("priority")).orElse(Integer.MAX_VALUE)))
                .toList());
        Map<String, Object> moved = sorted.stream()
                .filter(source -> longValue(source.get("sourceId")).orElse(-1L) == sourceId)
                .findFirst()
                .orElseThrow();
        sorted.remove(moved);
        int targetIndex = Math.max(0, Math.min(requestedPriority - 1, sorted.size()));
        sorted.add(targetIndex, moved);

        List<Map<String, Object>> priorities = new ArrayList<>();
        for (int index = 0; index < sorted.size(); index++) {
            priorities.add(Map.of(
                    "sourceId", longValue(sorted.get(index).get("sourceId")).orElseThrow(),
                    "priority", index + 1
            ));
        }

        return client.post(
                authorization,
                "/api/aliexpress/product-sourcing/%s/sources/reorder".formatted(localProductId),
                Map.of("sources", priorities),
                MAP_RESPONSE
        );
    }

    private void validateSource(String authorization, String productId, String skuId) {
        client.post(
                authorization,
                "/api/aliexpress/product-sources/validate",
                Map.of(
                        "aliExpressProductId", productId,
                        "aliExpressSkuId", skuId
                ),
                MAP_RESPONSE
        );
    }

    private Optional<Map<String, Object>> strategy(String authorization, String localProductId) {
        try {
            return Optional.of(client.get(
                    authorization,
                    "/api/aliexpress/product-sourcing/%s".formatted(localProductId),
                    MAP_RESPONSE
            ));
        } catch (AliExpressExchangeUpstreamException exception) {
            if (exception.statusCode().value() == 404) {
                return Optional.empty();
            }
            throw exception;
        }
    }

    private StrategyAndSource requireSourceOwner(String authorization, long sourceId) {
        List<Map<String, Object>> strategies = client.get(
                authorization,
                "/api/aliexpress/product-sourcing",
                LIST_RESPONSE
        );
        for (Map<String, Object> strategy : strategies) {
            String localProductId = stringValue(strategy.get("localProductId"));
            List<Map<String, Object>> sources = sources(strategy);
            Optional<Map<String, Object>> source = sources.stream()
                    .filter(candidate -> longValue(candidate.get("sourceId")).orElse(-1L) == sourceId)
                    .findFirst();
            if (source.isPresent()) {
                return new StrategyAndSource(localProductId, sources, source.get());
            }
        }
        throw new ResponseStatusException(HttpStatus.NOT_FOUND, "AliExpress product mapping source not found");
    }

    @SuppressWarnings("unchecked")
    private List<Map<String, Object>> sources(Map<String, Object> strategy) {
        Object value = strategy.get("sources");
        if (!(value instanceof List<?> list)) {
            return List.of();
        }
        return list.stream()
                .filter(Map.class::isInstance)
                .map(source -> (Map<String, Object>) source)
                .toList();
    }

    @SuppressWarnings("unchecked")
    private List<Map<String, Object>> variants(Map<String, Object> response) {
        Object value = response.get("variants");
        if (!(value instanceof List<?> list)) {
            return List.of();
        }
        return list.stream()
                .filter(Map.class::isInstance)
                .map(variant -> (Map<String, Object>) variant)
                .toList();
    }

    private Optional<Map<String, Object>> findSource(Map<String, Object> strategy, long sourceId) {
        return sources(strategy).stream()
                .filter(source -> longValue(source.get("sourceId")).orElse(-1L) == sourceId)
                .findFirst();
    }

    private Map<String, Object> toSourcePayload(Map<String, Object> source) {
        Map<String, Object> payload = new LinkedHashMap<>();
        putIfPresent(payload, "sourceId", source.get("sourceId"));
        putIfPresent(payload, "type", source.get("type"));
        putIfPresent(payload, "priority", source.get("priority"));
        putIfPresent(payload, "aliExpressProductId", source.get("aliExpressProductId"));
        putIfPresent(payload, "aliExpressSkuId", source.get("aliExpressSkuId"));
        putIfPresent(payload, "logisticsServiceName", source.get("logisticsServiceName"));
        putIfPresent(payload, "enabled", source.get("enabled"));
        putIfPresent(payload, "notes", source.get("notes"));
        return payload;
    }

    private Map<String, Object> withLocalProductId(Map<String, Object> source, String localProductId) {
        Map<String, Object> response = new LinkedHashMap<>(source);
        response.put("localProductId", localProductId);
        return response;
    }

    private String normalizeProductId(String value) {
        if (value == null || value.isBlank()) {
            throw new AliExpressBffValidationException(
                    HttpStatus.UNPROCESSABLE_ENTITY,
                    "aliExpressProductId",
                    "AliExpress product id is required"
            );
        }
        String trimmed = value.trim();
        if (trimmed.matches("\\d+")) {
            return trimmed;
        }
        Matcher matcher = PRODUCT_ID_PATTERN.matcher(trimmed);
        if (matcher.find()) {
            return matcher.group(1);
        }
        throw new AliExpressBffValidationException(
                HttpStatus.UNPROCESSABLE_ENTITY,
                "aliExpressProductId",
                "AliExpress product id could not be extracted"
        );
    }

    private String extractSkuId(String value) {
        if (value == null) {
            return null;
        }
        Matcher matcher = SKU_ID_PATTERN.matcher(value);
        return matcher.find() ? matcher.group(1) : null;
    }

    private void putIfPresent(Map<String, Object> payload, String key, Object value) {
        if (value instanceof String string && string.isBlank()) {
            return;
        }
        if (value != null) {
            payload.put(key, value instanceof String string ? string.trim() : value);
        }
    }

    private String stringValue(Object value) {
        return value == null ? null : value.toString();
    }

    private Optional<Integer> intValue(Object value) {
        if (value instanceof Number number) {
            return Optional.of(number.intValue());
        }
        if (value instanceof String string && !string.isBlank()) {
            return Optional.of(Integer.parseInt(string));
        }
        return Optional.empty();
    }

    private Optional<Long> longValue(Object value) {
        if (value instanceof Number number) {
            return Optional.of(number.longValue());
        }
        if (value instanceof String string && !string.isBlank()) {
            return Optional.of(Long.parseLong(string));
        }
        return Optional.empty();
    }

    private record StrategyAndSource(
            String localProductId,
            List<Map<String, Object>> sources,
            Map<String, Object> source
    ) {
    }
}
