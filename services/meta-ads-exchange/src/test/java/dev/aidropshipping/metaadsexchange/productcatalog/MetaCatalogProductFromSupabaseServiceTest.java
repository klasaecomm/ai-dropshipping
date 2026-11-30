package dev.aidropshipping.metaadsexchange.productcatalog;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.math.BigDecimal;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import dev.aidropshipping.metaadsexchange.meta.application.MetaCatalogService;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaCatalogProductEntity;
import dev.aidropshipping.metaadsexchange.web.dto.MetaCatalogProductCreateRequest;

class MetaCatalogProductFromSupabaseServiceTest {

    @Test
    void createsMetaCatalogProductFromCentralSupabaseProduct() {
        ProductCatalogPort productCatalogPort = mock(ProductCatalogPort.class);
        MetaCatalogService metaCatalogService = mock(MetaCatalogService.class);
        MetaCatalogProductEntity expected = mock(MetaCatalogProductEntity.class);
        MetaCatalogProductFromSupabaseService service = new MetaCatalogProductFromSupabaseService(
                productCatalogPort,
                metaCatalogService
        );
        UUID accountId = UUID.randomUUID();
        UUID catalogId = UUID.randomUUID();
        when(productCatalogPort.getProduct("shop-product-1")).thenReturn(new CentralProduct(
                "shop-product-1",
                "Knee Sleeve",
                "Knee Sleeve Ad",
                "Stabilizing compression sleeve",
                new BigDecimal("49.99"),
                "PLN",
                "https://cdn.test/thumb.jpg",
                "https://store.test/products/shop-product-1",
                List.of(new CentralProductAsset(
                        "asset-1",
                        "primary",
                        "image",
                        "https://cdn.test/primary.jpg",
                        true,
                        1
                ))
        ));
        when(metaCatalogService.createProduct(eq(accountId), eq("user-1"), eq(catalogId), org.mockito.ArgumentMatchers.any()))
                .thenReturn(expected);

        MetaCatalogProductEntity result = service.createProduct(accountId, "user-1", catalogId, "shop-product-1");

        assertThat(result).isSameAs(expected);
        ArgumentCaptor<MetaCatalogProductCreateRequest> requestCaptor =
                ArgumentCaptor.forClass(MetaCatalogProductCreateRequest.class);
        verify(metaCatalogService).createProduct(eq(accountId), eq("user-1"), eq(catalogId), requestCaptor.capture());
        MetaCatalogProductCreateRequest request = requestCaptor.getValue();
        assertThat(request.retailerId()).isEqualTo("shop-product-1");
        assertThat(request.name()).isEqualTo("Knee Sleeve Ad");
        assertThat(request.price()).isEqualTo("49.99");
        assertThat(request.currency()).isEqualTo("PLN");
        assertThat(request.imageUrl()).isEqualTo("https://cdn.test/primary.jpg");
        assertThat(request.url()).isEqualTo("https://store.test/products/shop-product-1");
    }
}
