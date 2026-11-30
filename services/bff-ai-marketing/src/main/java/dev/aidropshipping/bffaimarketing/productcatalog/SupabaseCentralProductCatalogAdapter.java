package dev.aidropshipping.bffaimarketing.productcatalog;

import java.math.BigDecimal;
import java.util.Arrays;
import java.util.List;
import java.util.Map;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.http.HttpHeaders;
import org.springframework.stereotype.Component;
import org.springframework.util.StringUtils;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.RestClientResponseException;
import dev.aidropshipping.bffaimarketing.config.ProductCatalogProperties;

@Component
@RequiredArgsConstructor
@Slf4j
class SupabaseCentralProductCatalogAdapter implements CentralProductCatalogPort {

    private final ProductCatalogProperties properties;

    @Override
    public ProductCatalogLookup lookup(String productId) {
        if (!properties.enabled()) {
            log.debug("product_catalog stage=lookup_skipped productId={} reason=disabled", productId);
            return new ProductCatalogLookup(false, java.util.Optional.empty(), "Supabase product catalog is disabled");
        }
        if (!StringUtils.hasText(properties.supabaseUrl()) || !StringUtils.hasText(properties.supabaseServiceRoleKey())) {
            log.error("product_catalog stage=lookup_failed productId={} reason=not_configured", productId);
            return new ProductCatalogLookup(true, java.util.Optional.empty(), "SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY is missing");
        }

        long startedAt = System.nanoTime();
        log.info("product_catalog stage=lookup_started productId={}", productId);
        try {
            RestClient restClient = RestClient.builder()
                .baseUrl(properties.supabaseUrl().replaceAll("/+$", ""))
                .defaultHeader("apikey", properties.supabaseServiceRoleKey())
                .defaultHeader(HttpHeaders.AUTHORIZATION, "Bearer " + properties.supabaseServiceRoleKey())
                .build();

            SupabaseProductRow[] rows = restClient.get()
                .uri(uriBuilder -> uriBuilder
                        .path("/rest/v1/products")
                        .queryParam("id", "eq." + productId)
                        .queryParam("select", "id,name,ad_name,price,price_currency,cogs,cogs_currency,thumbnail_url")
                        .queryParam("limit", "1")
                        .build())
                .retrieve()
                .body(SupabaseProductRow[].class);
            if (rows == null || rows.length == 0) {
                log.warn("product_catalog stage=lookup_not_found productId={} durationMs={}", productId, elapsedMillis(startedAt));
                return new ProductCatalogLookup(true, java.util.Optional.empty(), "Supabase product was not found");
            }

            SupabaseProductRow product = rows[0];
            List<ProductAsset> assets = assets(restClient, productId);
            List<Map<String, Object>> stores = optionalRows(
                    restClient,
                    "/rest/v1/stores",
                    "product_id",
                    productId,
                    "id,product_id,preview_url,content_url,status,created_at"
            );
            List<Map<String, Object>> orders = optionalRows(
                    restClient,
                    "/rest/v1/store_orders",
                    "product_id",
                    productId,
                    "id,product_id,status,total_amount,currency,created_at"
            );
            CentralProduct centralProduct = new CentralProduct(
                product.id(),
                product.name(),
                product.ad_name(),
                product.price(),
                StringUtils.hasText(product.price_currency()) ? product.price_currency() : "EUR",
                product.cogs(),
                StringUtils.hasText(product.cogs_currency()) ? product.cogs_currency() : product.price_currency(),
                product.thumbnail_url(),
                    assets,
                    stores,
                    orders
            );
            log.info(
                    "product_catalog stage=lookup_completed productId={} assetCount={} storeCount={} orderCount={} durationMs={}",
                    productId,
                    assets.size(),
                    stores.size(),
                    orders.size(),
                    elapsedMillis(startedAt)
            );
            return new ProductCatalogLookup(true, java.util.Optional.of(centralProduct), "Supabase product catalog is ready");
        } catch (RuntimeException exception) {
            log.error(
                    "product_catalog stage=lookup_failed productId={} errorType={} durationMs={}",
                    productId,
                    exception.getClass().getSimpleName(),
                    elapsedMillis(startedAt)
            );
            throw exception;
        }
    }

    private List<ProductAsset> assets(RestClient restClient, String productId) {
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
                .map(row -> new ProductAsset(
                        row.id(),
                        row.role(),
                        row.asset_type(),
                        row.url(),
                        Boolean.TRUE.equals(row.is_primary()),
                        row.sort_order() == null ? 100 : row.sort_order()
                ))
                .toList();
    }

    @SuppressWarnings("unchecked")
    private List<Map<String, Object>> optionalRows(
            RestClient restClient,
            String path,
            String productColumn,
            String productId,
            String select
    ) {
        try {
            Map[] rows = restClient.get()
                    .uri(uriBuilder -> uriBuilder
                            .path(path)
                            .queryParam(productColumn, "eq." + productId)
                            .queryParam("select", select)
                            .queryParam("order", "created_at.desc")
                            .queryParam("limit", "20")
                            .build())
                    .retrieve()
                    .body(Map[].class);
            return rows == null ? List.of() : Arrays.stream(rows)
                    .map(row -> (Map<String, Object>) row)
                    .toList();
        } catch (RestClientResponseException exception) {
            log.warn(
                    "product_catalog stage=optional_lookup_failed path={} httpStatus={}",
                    path,
                    exception.getStatusCode().value()
            );
            return List.of();
        }
    }

    private long elapsedMillis(long startedAt) {
        return (System.nanoTime() - startedAt) / 1_000_000;
    }

    private record SupabaseProductRow(
            String id,
            String name,
            String ad_name,
            BigDecimal price,
            String price_currency,
            BigDecimal cogs,
            String cogs_currency,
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
}
