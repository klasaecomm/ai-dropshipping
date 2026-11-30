package dev.aidropshipping.metaadsexchange.productcatalog;

import java.math.BigDecimal;
import java.util.List;

public record CentralProduct(
        String id,
        String name,
        String adName,
        String notes,
        BigDecimal price,
        String priceCurrency,
        String thumbnailUrl,
        String landingUrl,
        List<CentralProductAsset> assets
) {

    public String displayName() {
        return hasText(adName) ? adName.trim() : name;
    }

    public String primaryImageUrl() {
        return assets.stream()
                .filter(CentralProductAsset::isPrimary)
                .map(CentralProductAsset::url)
                .filter(CentralProduct::hasText)
                .findFirst()
                .orElse(thumbnailUrl);
    }

    private static boolean hasText(String value) {
        return value != null && !value.isBlank();
    }
}
