package dev.aidropshipping.aliexpressexchange.productcatalog;

import java.util.Arrays;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.http.HttpHeaders;
import org.springframework.stereotype.Component;
import org.springframework.util.StringUtils;
import org.springframework.web.client.RestClient;
import dev.aidropshipping.aliexpressexchange.domain.model.LocalProductId;
import dev.aidropshipping.aliexpressexchange.domain.port.ProductCatalogPort;

@Component
@RequiredArgsConstructor
@Slf4j
class SupabaseProductCatalogAdapter implements ProductCatalogPort {

    private final ProductCatalogProperties properties;

    @Override
    public void requireProductExists(LocalProductId localProductId) {
        if (!properties.enabled()) {
            log.debug(
                    "product_catalog stage=validation_skipped localProductId={} reason=disabled",
                    localProductId.value()
            );
            return;
        }
        if (!StringUtils.hasText(properties.supabaseUrl()) || !StringUtils.hasText(properties.supabaseServiceRoleKey())) {
            throw new ProductCatalogValidationException(
                    "localProductId",
                    "Supabase product catalog requires SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY"
            );
        }

        long startedAt = System.nanoTime();
        log.debug("product_catalog stage=validation_started localProductId={}", localProductId.value());
        try {
            RestClient restClient = RestClient.builder()
                .baseUrl(properties.supabaseUrl().replaceAll("/+$", ""))
                .defaultHeader("apikey", properties.supabaseServiceRoleKey())
                .defaultHeader(HttpHeaders.AUTHORIZATION, "Bearer " + properties.supabaseServiceRoleKey())
                .build();
            SupabaseProductRow[] rows = restClient.get()
                .uri(uriBuilder -> uriBuilder
                        .path("/rest/v1/products")
                        .queryParam("id", "eq." + localProductId.value())
                        .queryParam("select", "id")
                        .queryParam("limit", "1")
                        .build())
                .retrieve()
                .body(SupabaseProductRow[].class);

            boolean exists = Arrays.stream(rows == null ? new SupabaseProductRow[0] : rows)
                .anyMatch(row -> localProductId.value().equals(row.id()));
            if (!exists) {
                log.warn(
                        "product_catalog stage=validation_not_found localProductId={} durationMs={}",
                        localProductId.value(),
                        elapsedMillis(startedAt)
                );
                throw new ProductCatalogValidationException(
                        "localProductId",
                        "Supabase product does not exist: " + localProductId.value()
                );
            }
            log.debug(
                    "product_catalog stage=validation_completed localProductId={} durationMs={}",
                    localProductId.value(),
                    elapsedMillis(startedAt)
            );
        } catch (ProductCatalogValidationException exception) {
            throw exception;
        } catch (RuntimeException exception) {
            log.error(
                    "product_catalog stage=validation_failed localProductId={} errorType={} durationMs={}",
                    localProductId.value(),
                    exception.getClass().getSimpleName(),
                    elapsedMillis(startedAt)
            );
            throw exception;
        }
    }

    private long elapsedMillis(long startedAt) {
        return (System.nanoTime() - startedAt) / 1_000_000;
    }

    private record SupabaseProductRow(String id) {
    }
}
