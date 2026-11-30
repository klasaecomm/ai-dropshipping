package dev.aidropshipping.metaadsexchange.productcatalog;

import java.util.UUID;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import dev.aidropshipping.metaadsexchange.meta.application.MetaCatalogService;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaCatalogProductEntity;
import dev.aidropshipping.metaadsexchange.web.dto.MetaCatalogProductCreateRequest;

@Service
@RequiredArgsConstructor
public class MetaCatalogProductFromSupabaseService {

    private final ProductCatalogPort productCatalogPort;
    private final MetaCatalogService metaCatalogService;

    public MetaCatalogProductEntity createProduct(UUID accountId, String ownerUserId, UUID catalogId, String productId) {
        CentralProduct product = productCatalogPort.getProduct(productId);
        if (product.price() == null || product.price().signum() <= 0) {
            throw new IllegalArgumentException("Supabase product price must be greater than zero");
        }
        String imageUrl = product.primaryImageUrl();
        if (imageUrl == null || imageUrl.isBlank()) {
            throw new IllegalArgumentException("Supabase product requires thumbnail_url or primary product asset");
        }
        return metaCatalogService.createProduct(
                accountId,
                ownerUserId,
                catalogId,
                new MetaCatalogProductCreateRequest(
                        product.id(),
                        product.displayName(),
                        product.notes(),
                        "in stock",
                        "new",
                        product.price().stripTrailingZeros().toPlainString(),
                        product.priceCurrency(),
                        product.landingUrl(),
                        imageUrl,
                        null
                )
        );
    }
}
