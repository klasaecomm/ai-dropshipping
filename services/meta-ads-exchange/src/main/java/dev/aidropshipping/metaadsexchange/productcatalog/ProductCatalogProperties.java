package dev.aidropshipping.metaadsexchange.productcatalog;

import org.springframework.boot.context.properties.ConfigurationProperties;

@ConfigurationProperties(prefix = "app.product-catalog")
public record ProductCatalogProperties(
        boolean enabled,
        String supabaseUrl,
        String supabaseServiceRoleKey,
        String defaultProductUrlTemplate
) {

    public ProductCatalogProperties {
        defaultProductUrlTemplate = hasText(defaultProductUrlTemplate)
                ? defaultProductUrlTemplate
                : "https://example.com/products/{productId}";
    }

    String productUrl(String productId) {
        return defaultProductUrlTemplate.replace("{productId}", productId);
    }

    private static boolean hasText(String value) {
        return value != null && !value.isBlank();
    }
}
