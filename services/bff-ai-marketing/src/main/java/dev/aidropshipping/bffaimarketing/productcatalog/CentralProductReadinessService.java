package dev.aidropshipping.bffaimarketing.productcatalog;

import java.math.BigDecimal;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import lombok.RequiredArgsConstructor;
import org.springframework.core.ParameterizedTypeReference;
import org.springframework.stereotype.Service;
import dev.aidropshipping.bffaimarketing.aliexpress.AliExpressExchangeClient;
import dev.aidropshipping.bffaimarketing.meta.MetaAdsExchangeClient;

@Service
@RequiredArgsConstructor
class CentralProductReadinessService {

    private static final ParameterizedTypeReference<Object> OBJECT_RESPONSE =
            new ParameterizedTypeReference<>() {
            };
    private static final ParameterizedTypeReference<List<Map<String, Object>>> PRODUCT_LIST_RESPONSE =
            new ParameterizedTypeReference<>() {
            };

    private final CentralProductCatalogPort productCatalogPort;
    private final AliExpressExchangeClient aliExpressExchangeClient;
    private final MetaAdsExchangeClient metaAdsExchangeClient;

    ProductReadinessResponse readiness(
            String authorization,
            String productId,
            UUID accountId,
            UUID catalogId
    ) {
        ProductCatalogLookup lookup = productCatalogPort.lookup(productId);
        CentralProduct product = lookup.product().orElse(null);
        Object aliExpressSources = aliExpressSources(authorization, productId);

        return new ProductReadinessResponse(
                productId,
                new CatalogStatus(
                        lookup.enabled(),
                        product != null,
                        product == null ? "NOT_READY" : "READY",
                        lookup.message()
                ),
                product,
                price(product),
                product == null ? List.of() : product.assets(),
                aliExpressSources,
                product == null ? List.of() : product.stores(),
                product == null ? List.of() : product.storeOrders(),
                metaCatalogReadiness(authorization, productId, accountId, catalogId)
        );
    }

    private MetaCatalogReadiness metaCatalogReadiness(
            String authorization,
            String productId,
            UUID accountId,
            UUID catalogId
    ) {
        if (accountId == null && catalogId == null) {
            return new MetaCatalogReadiness(
                    "NOT_CHECKED",
                    "Provide both accountId and catalogId to check the Meta catalog"
            );
        }
        if (accountId == null || catalogId == null) {
            return new MetaCatalogReadiness(
                    "INVALID_CONTEXT",
                    "Both accountId and catalogId are required to check the Meta catalog"
            );
        }

        try {
            List<Map<String, Object>> products = metaAdsExchangeClient.get(
                    authorization,
                    "/api/meta/accounts/%s/catalogs/%s/products".formatted(accountId, catalogId),
                    PRODUCT_LIST_RESPONSE
            );
            Map<String, Object> matchingProduct = products == null ? null : products.stream()
                    .filter(product -> productId.equals(stringValue(product, "retailerId", "retailer_id")))
                    .findFirst()
                    .orElse(null);
            if (matchingProduct == null) {
                return new MetaCatalogReadiness("NOT_READY", "Product is missing from the selected Meta catalog");
            }
            String upstreamStatus = stringValue(matchingProduct, "status");
            if ("FAILED".equalsIgnoreCase(upstreamStatus) || "DELETED".equalsIgnoreCase(upstreamStatus)) {
                return new MetaCatalogReadiness(
                        "NOT_READY",
                        "Meta catalog product status is " + upstreamStatus.toUpperCase()
                );
            }
            return new MetaCatalogReadiness(
                    "READY",
                    upstreamStatus == null
                            ? "Product exists in the selected Meta catalog"
                            : "Product exists in the selected Meta catalog with status " + upstreamStatus
            );
        } catch (RuntimeException exception) {
            return new MetaCatalogReadiness("UNAVAILABLE", "Meta catalog status is temporarily unavailable");
        }
    }

    private String stringValue(Map<String, Object> values, String... keys) {
        for (String key : keys) {
            Object value = values.get(key);
            if (value != null && !value.toString().isBlank()) {
                return value.toString();
            }
        }
        return null;
    }

    private Object aliExpressSources(String authorization, String productId) {
        try {
            return aliExpressExchangeClient.get(
                    authorization,
                    "/api/aliexpress/product-sourcing/%s".formatted(productId),
                    OBJECT_RESPONSE
            );
        } catch (RuntimeException exception) {
            return java.util.Map.of(
                    "status", "NOT_READY",
                    "message", "AliExpress sources are not available for this product"
            );
        }
    }

    private PriceReadiness price(CentralProduct product) {
        if (product == null) {
            return new PriceReadiness(null, null, null, null, false);
        }
        BigDecimal price = product.price();
        String currency = product.priceCurrency();
        return new PriceReadiness(
                price,
                currency,
                product.cogs(),
                product.cogsCurrency(),
                price != null && price.signum() > 0 && currency != null && !currency.isBlank()
        );
    }
}
