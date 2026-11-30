package dev.aidropshipping.aliexpressexchange.productcatalog;

import org.springframework.boot.context.properties.ConfigurationProperties;

@ConfigurationProperties(prefix = "app.product-catalog")
public record ProductCatalogProperties(
        boolean enabled,
        String supabaseUrl,
        String supabaseServiceRoleKey
) {
}
