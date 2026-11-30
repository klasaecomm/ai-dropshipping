package dev.aidropshipping.bffaimarketing.productcatalog;

import java.math.BigDecimal;
import java.util.List;
import java.util.Map;

record CentralProduct(
        String id,
        String name,
        String adName,
        BigDecimal price,
        String priceCurrency,
        BigDecimal cogs,
        String cogsCurrency,
        String thumbnailUrl,
        List<ProductAsset> assets,
        List<Map<String, Object>> stores,
        List<Map<String, Object>> storeOrders
) {
}

record ProductAsset(
        String id,
        String role,
        String assetType,
        String url,
        boolean isPrimary,
        int sortOrder
) {
}

record ProductReadinessResponse(
        String productId,
        CatalogStatus catalog,
        CentralProduct product,
        PriceReadiness price,
        List<ProductAsset> assets,
        Object aliExpressSources,
        List<Map<String, Object>> stores,
        List<Map<String, Object>> storeOrders,
        MetaCatalogReadiness metaCatalog
) {
}

record CatalogStatus(
        boolean enabled,
        boolean found,
        String status,
        String message
) {
}

record PriceReadiness(
        BigDecimal value,
        String currency,
        BigDecimal cogs,
        String cogsCurrency,
        boolean ready
) {
}

record MetaCatalogReadiness(
        String status,
        String message
) {
}
