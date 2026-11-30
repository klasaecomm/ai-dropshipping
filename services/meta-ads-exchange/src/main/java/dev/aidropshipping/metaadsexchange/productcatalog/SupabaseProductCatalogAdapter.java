package dev.aidropshipping.metaadsexchange.productcatalog;

import java.math.BigDecimal;
import java.util.Arrays;
import java.util.Comparator;
import java.util.List;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpHeaders;
import org.springframework.stereotype.Component;
import org.springframework.util.StringUtils;
import org.springframework.web.client.RestClient;

@Component
@RequiredArgsConstructor
class SupabaseProductCatalogAdapter implements ProductCatalogPort {

    private final ProductCatalogProperties properties;

    @Override
    public CentralProduct getProduct(String productId) {
        ensureConfigured();
        RestClient restClient = RestClient.builder()
                .baseUrl(properties.supabaseUrl().replaceAll("/+$", ""))
                .defaultHeader("apikey", properties.supabaseServiceRoleKey())
                .defaultHeader(HttpHeaders.AUTHORIZATION, "Bearer " + properties.supabaseServiceRoleKey())
                .build();

        SupabaseProductRow[] products = restClient.get()
                .uri(uriBuilder -> uriBuilder
                        .path("/rest/v1/products")
                        .queryParam("id", "eq." + productId)
                        .queryParam("select", "id,name,ad_name,notes,price,price_currency,thumbnail_url")
                        .build())
                .retrieve()
                .body(SupabaseProductRow[].class);

        SupabaseProductRow product = products == null || products.length == 0 ? null : products[0];
        if (product == null) {
            throw new ProductCatalogNotFoundException(productId);
        }

        List<CentralProductAsset> assets = assets(restClient, productId);
        String landingUrl = latestStoreUrl(restClient, productId);
        return new CentralProduct(
                product.id(),
                product.name(),
                product.ad_name(),
                product.notes(),
                product.price(),
                StringUtils.hasText(product.price_currency()) ? product.price_currency() : "EUR",
                product.thumbnail_url(),
                StringUtils.hasText(landingUrl) ? landingUrl : properties.productUrl(productId),
                assets
        );
    }

    private List<CentralProductAsset> assets(RestClient restClient, String productId) {
        SupabaseProductAssetRow[] rows = restClient.get()
                .uri(uriBuilder -> uriBuilder
                        .path("/rest/v1/product_assets")
                        .queryParam("product_id", "eq." + productId)
                        .queryParam("select", "id,role,asset_type,url,is_primary,sort_order")
                        .queryParam("order", "sort_order.asc,created_at.desc")
                        .build())
                .retrieve()
                .body(SupabaseProductAssetRow[].class);
        return Arrays.stream(rows == null ? new SupabaseProductAssetRow[0] : rows)
                .map(row -> new CentralProductAsset(
                        row.id(),
                        row.role(),
                        row.asset_type(),
                        row.url(),
                        Boolean.TRUE.equals(row.is_primary()),
                        row.sort_order() == null ? 100 : row.sort_order()
                ))
                .sorted(Comparator.comparingInt(CentralProductAsset::sortOrder))
                .toList();
    }

    private String latestStoreUrl(RestClient restClient, String productId) {
        SupabaseStoreRow[] rows = restClient.get()
                .uri(uriBuilder -> uriBuilder
                        .path("/rest/v1/stores")
                        .queryParam("product_id", "eq." + productId)
                        .queryParam("select", "preview_url,content_url")
                        .queryParam("order", "created_at.desc")
                        .queryParam("limit", "1")
                        .build())
                .retrieve()
                .body(SupabaseStoreRow[].class);
        if (rows == null || rows.length == 0) {
            return null;
        }
        return StringUtils.hasText(rows[0].preview_url()) ? rows[0].preview_url() : rows[0].content_url();
    }

    private void ensureConfigured() {
        if (!properties.enabled()) {
            throw new ProductCatalogNotConfiguredException("Supabase product catalog is disabled");
        }
        if (!StringUtils.hasText(properties.supabaseUrl()) || !StringUtils.hasText(properties.supabaseServiceRoleKey())) {
            throw new ProductCatalogNotConfiguredException("Supabase product catalog requires SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY");
        }
    }

    private record SupabaseProductRow(
            String id,
            String name,
            String ad_name,
            String notes,
            BigDecimal price,
            String price_currency,
            String thumbnail_url
    ) {
    }

    private record SupabaseProductAssetRow(
            String id,
            String role,
            String asset_type,
            String url,
            Boolean is_primary,
            Integer sort_order
    ) {
    }

    private record SupabaseStoreRow(String preview_url, String content_url) {
    }
}
