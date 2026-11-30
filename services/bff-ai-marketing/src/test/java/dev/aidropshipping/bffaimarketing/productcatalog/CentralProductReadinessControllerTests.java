package dev.aidropshipping.bffaimarketing.productcatalog;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.math.BigDecimal;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.HttpHeaders;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import dev.aidropshipping.bffaimarketing.aliexpress.AliExpressExchangeClient;
import dev.aidropshipping.bffaimarketing.meta.MetaAdsExchangeClient;

@SpringBootTest(properties = {
        "app.security.mock-token.enabled=true",
        "app.security.mock-token.token=test-token",
        "app.security.mock-token.roles=META_ADS_ADMIN,META_ADS_BUYER,META_ADS_VIEWER,META_ADS_SYSTEM"
})
@AutoConfigureMockMvc
class CentralProductReadinessControllerTests {

    private static final String AUTHORIZATION = "Bearer test-token";

    @Autowired
    private MockMvc mockMvc;

    @MockitoBean
    private CentralProductCatalogPort productCatalogPort;

    @MockitoBean
    private AliExpressExchangeClient aliExpressExchangeClient;

    @MockitoBean
    private MetaAdsExchangeClient metaAdsExchangeClient;

    @Test
    void returnsCentralCatalogAndAliExpressReadinessForProduct() throws Exception {
        when(productCatalogPort.lookup("shop-product-1")).thenReturn(new ProductCatalogLookup(
                true,
                Optional.of(new CentralProduct(
                        "shop-product-1",
                        "Knee Sleeve",
                        "Knee Sleeve Ad",
                        new BigDecimal("49.99"),
                        "PLN",
                        new BigDecimal("14.25"),
                        "PLN",
                        "https://cdn.test/thumb.jpg",
                        List.of(new ProductAsset(
                                "asset-1",
                                "primary",
                                "image",
                                "https://cdn.test/primary.jpg",
                                true,
                                1
                        )),
                        List.of(Map.of("id", "store-1", "preview_url", "https://store.test")),
                        List.of(Map.of("id", "order-1", "status", "paid"))
                )),
                "Supabase product catalog is ready"
        ));
        when(aliExpressExchangeClient.get(eq(AUTHORIZATION), eq("/api/aliexpress/product-sourcing/shop-product-1"), any()))
                .thenReturn(Map.of("localProductId", "shop-product-1", "sources", List.of(Map.of("type", "PRIMARY"))));

        mockMvc.perform(get("/bff/products/shop-product-1/readiness")
                        .header(HttpHeaders.AUTHORIZATION, AUTHORIZATION))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.productId").value("shop-product-1"))
                .andExpect(jsonPath("$.catalog.status").value("READY"))
                .andExpect(jsonPath("$.product.price").value(49.99))
                .andExpect(jsonPath("$.price.currency").value("PLN"))
                .andExpect(jsonPath("$.assets[0].url").value("https://cdn.test/primary.jpg"))
                .andExpect(jsonPath("$.aliExpressSources.localProductId").value("shop-product-1"))
                .andExpect(jsonPath("$.stores[0].id").value("store-1"))
                .andExpect(jsonPath("$.storeOrders[0].id").value("order-1"))
                .andExpect(jsonPath("$.metaCatalog.status").value("NOT_CHECKED"));
    }

    @Test
    void reportsReadyWhenProductExistsInSelectedMetaCatalog() throws Exception {
        when(productCatalogPort.lookup("shop-product-1")).thenReturn(new ProductCatalogLookup(
                true,
                Optional.empty(),
                "Supabase product was not found"
        ));
        when(aliExpressExchangeClient.get(eq(AUTHORIZATION), eq("/api/aliexpress/product-sourcing/shop-product-1"), any()))
                .thenReturn(Map.of("localProductId", "shop-product-1"));
        when(metaAdsExchangeClient.get(
                eq(AUTHORIZATION),
                eq("/api/meta/accounts/00000000-0000-0000-0000-000000000001/catalogs/00000000-0000-0000-0000-000000000002/products"),
                any()
        )).thenReturn(List.of(Map.of(
                "retailerId", "shop-product-1",
                "status", "SENT"
        )));

        mockMvc.perform(get("/bff/products/shop-product-1/readiness")
                        .queryParam("accountId", "00000000-0000-0000-0000-000000000001")
                        .queryParam("catalogId", "00000000-0000-0000-0000-000000000002")
                        .header(HttpHeaders.AUTHORIZATION, AUTHORIZATION))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.metaCatalog.status").value("READY"))
                .andExpect(jsonPath("$.metaCatalog.message").value("Product exists in the selected Meta catalog with status SENT"));
    }

    @Test
    void reportsInvalidMetaContextWhenOnlyAccountIsProvided() throws Exception {
        when(productCatalogPort.lookup("shop-product-1")).thenReturn(new ProductCatalogLookup(
                true,
                Optional.empty(),
                "Supabase product was not found"
        ));
        when(aliExpressExchangeClient.get(eq(AUTHORIZATION), eq("/api/aliexpress/product-sourcing/shop-product-1"), any()))
                .thenReturn(Map.of("localProductId", "shop-product-1"));

        mockMvc.perform(get("/bff/products/shop-product-1/readiness")
                        .queryParam("accountId", "00000000-0000-0000-0000-000000000001")
                        .header(HttpHeaders.AUTHORIZATION, AUTHORIZATION))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.metaCatalog.status").value("INVALID_CONTEXT"));
    }

    @Test
    void returnsDisabledCatalogStatusWithoutFailingWhenSupabaseIsOff() throws Exception {
        when(productCatalogPort.lookup("shop-product-1")).thenReturn(new ProductCatalogLookup(
                false,
                Optional.empty(),
                "Supabase product catalog is disabled"
        ));
        when(aliExpressExchangeClient.get(eq(AUTHORIZATION), eq("/api/aliexpress/product-sourcing/shop-product-1"), any()))
                .thenReturn(Map.of("localProductId", "shop-product-1"));

        mockMvc.perform(get("/bff/products/shop-product-1/readiness")
                        .header(HttpHeaders.AUTHORIZATION, AUTHORIZATION))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.catalog.enabled").value(false))
                .andExpect(jsonPath("$.catalog.status").value("NOT_READY"))
                .andExpect(jsonPath("$.price.ready").value(false));
    }
}
