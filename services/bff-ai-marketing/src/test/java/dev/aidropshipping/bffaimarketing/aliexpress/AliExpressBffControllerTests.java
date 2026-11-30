package dev.aidropshipping.bffaimarketing.aliexpress;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;

class AliExpressBffControllerTests {

    private static final String AUTHORIZATION = "Bearer keycloak-token";

    private final AliExpressExchangeClient client = mock(AliExpressExchangeClient.class);
    private final AliExpressOrderReadModelService orderReadModelService = mock(AliExpressOrderReadModelService.class);
    private final AliExpressProductMappingService productMappingService = mock(AliExpressProductMappingService.class);
    private final AliExpressProductFulfillmentEventService fulfillmentEventService =
            mock(AliExpressProductFulfillmentEventService.class);
    private final AliExpressBffController controller = new AliExpressBffController(
            client,
            orderReadModelService,
            productMappingService,
            fulfillmentEventService
    );

    @Test
    void forwardsAuthorizedOauthStartWithoutExposingUnexpectedProviderSecrets() {
        when(client.get(eq(AUTHORIZATION),eq("/api/aliexpress/oauth/authorize"),any())).thenReturn(Map.of(
                "authorizationUrl","https://api-sg.aliexpress.com/oauth/authorize?state=one-time",
                "expiresIn",600,"accessToken","must-not-reach-the-browser"));
        assertThat(controller.oauthAuthorize(AUTHORIZATION).getBody()).containsOnlyKeys("authorizationUrl","expiresIn");
        verify(client).get(eq(AUTHORIZATION),eq("/api/aliexpress/oauth/authorize"),any());
    }

    @Test
    void delegatesProductMappingToMappingService() {
        AliExpressBffController.ProductMappingRequest request = new AliExpressBffController.ProductMappingRequest(
                " shop-product-1 ",
                " 100500123 ",
                " 200300456 "
        );
        when(productMappingService.addMapping(AUTHORIZATION, request)).thenReturn(Map.of(
                "localProductId", "shop-product-1",
                "aliExpressProductId", "100500123",
                "aliExpressSkuId", "200300456"
        ));

        Map<String, Object> response = controller.mapProduct(AUTHORIZATION, request);

        assertThat(response).containsEntry("localProductId", "shop-product-1");
        verify(productMappingService).addMapping(AUTHORIZATION, request);
    }

    @Test
    void forwardsKeywordSearchToAliExpressExchange() {
        Map<String, Object> request = Map.of("keyword", "electric shoe dryer", "productCount", 20);
        when(client.post(eq(AUTHORIZATION), eq("/api/aliexpress/text-search"), eq(request), any()))
                .thenReturn(Map.of("count", 1, "products", List.of(Map.of("productId", "1005006111111111"))));
        assertThat(controller.textSearch(AUTHORIZATION, request)).containsEntry("count", 1);
        verify(client).post(eq(AUTHORIZATION), eq("/api/aliexpress/text-search"), eq(request), any());
    }

    @Test
    void forwardsProductDetailsWithTheExistingAuthorizedProviderIdentity() {
        Map<String,Object> details = Map.of("productId","10050000000001","title","Jar opener",
                "properties",List.of(Map.of("name","Material","value","Silicone")),
                "imageUrls",List.of("https://cdn.test/product.jpg"));
        when(client.get(eq(AUTHORIZATION),eq("/api/aliexpress/products/10050000000001/details"),any())).thenReturn(details);
        assertThat(controller.productDetails(AUTHORIZATION,"10050000000001")).isEqualTo(details);
        verify(client).get(eq(AUTHORIZATION),eq("/api/aliexpress/products/10050000000001/details"),any());
    }

    @Test
    void delegatesOrderPlacementToReadModelService() {
        AliExpressBffController.PlaceOrderRequest request = orderRequest();
        when(orderReadModelService.placeOrder(AUTHORIZATION, null, request))
                .thenReturn(Map.of("aliExpressOrderId", "SANDBOX-AE-1001"));

        Map<String, Object> response = controller.placeOrder(AUTHORIZATION, null, request);

        assertThat(response).containsEntry("aliExpressOrderId", "SANDBOX-AE-1001");
        verify(orderReadModelService).placeOrder(AUTHORIZATION, null, request);
    }

    @Test
    void forwardsTheSelectedSkuWarehouseToShipping() {
        String path = "/api/aliexpress/products/10050000000001/variants/12000000000001/shipping-options?countryIsoCode=PL&quantity=1&shipFromCountryIsoCode=ES";
        when(client.get(eq(AUTHORIZATION),eq(path),any())).thenReturn(List.of(Map.of("freightAmount","1.99")));
        assertThat(controller.productShippingOptions(AUTHORIZATION,"10050000000001","12000000000001","PL",1,"ES"))
                .hasSize(1);
        verify(client).get(eq(AUTHORIZATION),eq(path),any());
    }

    @Test
    void forwardsDeliveryOptionsForTheSelectedSku() {
        String path = "/api/aliexpress/products/1005000000000002/variants/12000000000000011/delivery-options?countryIsoCode=PL&quantity=1";
        when(client.get(eq(AUTHORIZATION),eq(path),any())).thenReturn(List.of(Map.of("code","CAINIAO_FULFILLMENT_STD_PRE_SG","minDeliveryDays",15,"maxDeliveryDays",20)));
        assertThat(controller.productDeliveryOptions(AUTHORIZATION,"1005000000000002","12000000000000011","PL",1))
                .singleElement().satisfies(option -> assertThat(option).containsEntry("maxDeliveryDays",20));
        verify(client).get(eq(AUTHORIZATION),eq(path),any());
    }

    @Test
    void forwardsCustomerCountryToMarketQuoteWithoutPolishDefault() {
        String path = "/api/aliexpress/products/10050000000001/variants/12000000000001/market-quote?countryIsoCode=DE&quantity=1&shipFromCountryIsoCode=CN";
        when(client.get(eq(AUTHORIZATION),eq(path),any())).thenReturn(Map.of("countryIsoCode","DE","skuFound",true));
        assertThat(controller.productMarketQuote(AUTHORIZATION,"10050000000001","12000000000001","DE",1,"CN"))
                .containsEntry("countryIsoCode","DE");
        verify(client).get(eq(AUTHORIZATION),eq(path),any());
    }

    @Test
    void delegatesProductOrderListToReadModelService() {
        AliExpressProductOrdersResponse expectedResponse = new AliExpressProductOrdersResponse(
                "shop-product-1",
                List.of(new AliExpressOrderResponse(
                        "SANDBOX-AE-1001",
                        "store-order-1",
                        "shop-product-1",
                        2,
                        "WAIT_SELLER_SEND_GOODS",
                        Instant.parse("2026-06-30T10:00:00Z"),
                        new AliExpressTrackingSnapshot("LP123", "In transit", Instant.parse("2026-06-30T11:00:00Z")),
                        new AliExpressShippingAddressSnapshot(
                                "Jan Kowalski",
                                "+48123123123",
                                "PL",
                                "Mazowieckie",
                                "Warszawa",
                                "Prosta 1",
                                "",
                                "00-001"
                        ),
                        "AliExpress Standard Shipping",
                        Instant.parse("2026-06-29T09:00:00Z"),
                        new AliExpressMoneyAmount(new BigDecimal("12.34"), "USD")
                ))
        );
        when(orderReadModelService.ordersForProduct(
                eq(AUTHORIZATION),
                eq("shop-product-1"),
                eq("WAIT_SELLER_SEND_GOODS"),
                eq(25),
                eq("2026-06-30T10:00:00Z")
        )).thenReturn(expectedResponse);

        AliExpressProductOrdersResponse response = controller.productOrders(
                AUTHORIZATION,
                "shop-product-1",
                "WAIT_SELLER_SEND_GOODS",
                25,
                "2026-06-30T10:00:00Z"
        );

        assertThat(response).isSameAs(expectedResponse);
        verify(orderReadModelService).ordersForProduct(
                AUTHORIZATION,
                "shop-product-1",
                "WAIT_SELLER_SEND_GOODS",
                25,
                "2026-06-30T10:00:00Z"
        );
    }

    @Test
    void delegatesProductFulfillmentEventHistory() {
        AliExpressProductFulfillmentEventsResponse expected = new AliExpressProductFulfillmentEventsResponse(
                "shop-product-1",
                List.of()
        );
        when(fulfillmentEventService.eventsForProduct("shop-product-1", 25)).thenReturn(expected);

        AliExpressProductFulfillmentEventsResponse response = controller.productFulfillmentEvents(
                AUTHORIZATION,
                "shop-product-1",
                25
        );

        assertThat(response).isSameAs(expected);
        verify(fulfillmentEventService).eventsForProduct("shop-product-1", 25);
    }

    @Test
    void proxiesProductSourcingStrategyToAliExpressExchange() {
        AliExpressBffController.ProductSourcingStrategyRequest request = new AliExpressBffController.ProductSourcingStrategyRequest(
                List.of(
                        new AliExpressBffController.ProductSourceRequest(
                                null,
                                "PRIMARY",
                                1,
                                "100500123",
                                "200300456",
                                "AliExpress Standard Shipping",
                                true,
                                "Default supplier"
                        ),
                        new AliExpressBffController.ProductSourceRequest(
                                null,
                                "BACKUP",
                                2,
                                "100500999",
                                "200300999",
                                null,
                                true,
                                "Backup supplier"
                        )
                )
        );
        when(client.put(
                eq(AUTHORIZATION),
                eq("/api/aliexpress/product-sourcing/shop-product-1"),
                any(),
                any()
        )).thenReturn(Map.of("localProductId", "shop-product-1"));

        Map<String, Object> response = controller.saveProductSourcingStrategy(AUTHORIZATION, "shop-product-1", request);

        assertThat(response).containsEntry("localProductId", "shop-product-1");
        verify(client).put(
                eq(AUTHORIZATION),
                eq("/api/aliexpress/product-sourcing/shop-product-1"),
                eq(Map.of("sources", List.of(
                        Map.of(
                                "type", "PRIMARY",
                                "priority", 1,
                                "aliExpressProductId", "100500123",
                                "aliExpressSkuId", "200300456",
                                "logisticsServiceName", "AliExpress Standard Shipping",
                                "enabled", true,
                                "notes", "Default supplier"
                        ),
                        Map.of(
                                "type", "BACKUP",
                                "priority", 2,
                                "aliExpressProductId", "100500999",
                                "aliExpressSkuId", "200300999",
                                "enabled", true,
                                "notes", "Backup supplier"
                        )
                ))),
                any()
        );
    }

    @Test
    void proxiesStatusAndTrackingLookups() {
        when(client.get(eq(AUTHORIZATION), eq("/api/aliexpress/orders/ae-order-1/status"), any()))
                .thenReturn(Map.of("status", "WAIT_SELLER_SEND_GOODS"));
        when(orderReadModelService.tracking(AUTHORIZATION, "ae-order-1"))
                .thenReturn(Map.of("trackingNumber", "LP123"));

        assertThat(controller.orderStatus(AUTHORIZATION, "ae-order-1"))
                .containsEntry("status", "WAIT_SELLER_SEND_GOODS");
        assertThat(controller.tracking(AUTHORIZATION, "ae-order-1"))
                .containsEntry("trackingNumber", "LP123");
    }

    private AliExpressBffController.PlaceOrderRequest orderRequest() {
        return new AliExpressBffController.PlaceOrderRequest(
                null,
                null,
                new AliExpressBffController.CustomerShippingAddressRequest(
                        "Jan Kowalski",
                        "+48123123123",
                        "jan@example.com",
                        "PL",
                        "Mazowieckie",
                        "Warszawa",
                        "Prosta 1",
                        "",
                        "00-001"
                ),
                List.of(new AliExpressBffController.OrderLineRequest("shop-product-1", 2, "FORCE_SOURCE", 42L)),
                "AliExpress Standard Shipping"
        );
    }
}
