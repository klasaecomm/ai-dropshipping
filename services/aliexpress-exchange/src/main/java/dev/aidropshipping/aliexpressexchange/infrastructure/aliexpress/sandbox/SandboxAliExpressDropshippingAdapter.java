package dev.aidropshipping.aliexpressexchange.infrastructure.aliexpress.sandbox;

import java.time.Clock;
import java.time.Instant;
import java.math.BigDecimal;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicLong;
import lombok.RequiredArgsConstructor;
import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Component;
import dev.aidropshipping.aliexpressexchange.domain.model.AliExpressAddressNode;
import dev.aidropshipping.aliexpressexchange.domain.model.AliExpressOrderItem;
import dev.aidropshipping.aliexpressexchange.domain.model.AliExpressOrderRequest;
import dev.aidropshipping.aliexpressexchange.domain.model.AliExpressOrderStatus;
import dev.aidropshipping.aliexpressexchange.domain.model.AliExpressProductId;
import dev.aidropshipping.aliexpressexchange.domain.model.AliExpressShippingOption;
import dev.aidropshipping.aliexpressexchange.domain.model.AliExpressSkuId;
import dev.aidropshipping.aliexpressexchange.domain.model.AliExpressSkuVariant;
import dev.aidropshipping.aliexpressexchange.domain.model.CustomerShippingAddress;
import dev.aidropshipping.aliexpressexchange.domain.model.PlacedAliExpressOrder;
import dev.aidropshipping.aliexpressexchange.domain.model.ShipmentTracking;
import dev.aidropshipping.aliexpressexchange.domain.port.AliExpressDropshippingPort;
import dev.aidropshipping.aliexpressexchange.domain.service.AliExpressProductSourceValidationException;
import dev.aidropshipping.aliexpressexchange.infrastructure.aliexpress.AliExpressApiException;
import dev.aidropshipping.aliexpressexchange.infrastructure.aliexpress.AliExpressDropshippingMethods;

@Component
@Profile("sandbox")
@RequiredArgsConstructor
class SandboxAliExpressDropshippingAdapter implements AliExpressDropshippingPort {

    private final AliExpressSandboxProperties properties;
    private final Map<String, SandboxAliExpressOrder> orders = new ConcurrentHashMap<>();
    private final AtomicLong sequence = new AtomicLong(1000);
    private final Clock clock = Clock.systemUTC();

    @Override
    public PlacedAliExpressOrder placeOrder(AliExpressOrderRequest orderRequest) {
        long nextSequence = sequence.incrementAndGet();
        String orderId = properties.orderIdPrefix() + "-" + nextSequence;
        String trackingNumber = properties.trackingPrefix() + nextSequence;

        SandboxAliExpressOrder order = new SandboxAliExpressOrder(
                orderId,
                orderRequest.externalOrderId(),
                orderRequest.shippingAddress(),
                orderRequest.items(),
                properties.initialOrderStatus(),
                trackingNumber,
                properties.initialTrackingStatus(),
                Instant.now(clock)
        );
        orders.put(orderId, order);

        return new PlacedAliExpressOrder(orderId, placeOrderResponse(order));
    }

    @Override
    public AliExpressOrderStatus getOrderStatus(String aliExpressOrderId) {
        SandboxAliExpressOrder order = requireOrder(aliExpressOrderId);
        return new AliExpressOrderStatus(order.aliExpressOrderId(), order.orderStatus(), orderDetailsResponse(order));
    }

    @Override
    public ShipmentTracking getTracking(String aliExpressOrderId) {
        SandboxAliExpressOrder order = requireOrder(aliExpressOrderId);
        return new ShipmentTracking(
                order.aliExpressOrderId(),
                order.trackingNumber(),
                order.trackingStatus(),
                trackingInfoResponse(order)
        );
    }

    @Override
    public void validateProductSource(AliExpressProductId productId, AliExpressSkuId skuId) {
        if (productId.value().startsWith("0")) {
            throw new AliExpressProductSourceValidationException(
                    "aliExpressProductId",
                    "AliExpress product id does not exist"
            );
        }
        if (skuId.value().startsWith("0")) {
            throw new AliExpressProductSourceValidationException(
                    "aliExpressSkuId",
                    "AliExpress SKU id does not exist for product"
            );
        }
    }

    @Override
    public List<AliExpressSkuVariant> getProductVariants(AliExpressProductId productId, String shipToCountryIsoCode) {
        return getProductVariants(productId);
    }

    @Override
    public List<AliExpressSkuVariant> getProductVariants(AliExpressProductId productId) {
        validateProductSource(productId, new AliExpressSkuId("1"));
        return List.of(
                new AliExpressSkuVariant(
                        "12000000000000001",
                        "14:200002130",
                        "Black 1Pcs",
                        3,
                        true,
                        "https://example.test/black-1pcs.jpg",
                        new BigDecimal("12.34"),
                        "PLN"
                ),
                new AliExpressSkuVariant(
                        "12000000000000002",
                        "14:29",
                        "Black 2Pcs",
                        24,
                        true,
                        "https://example.test/black-2pcs.jpg",
                        new BigDecimal("21.50"),
                        "PLN"
                )
        );
    }

    @Override
    public List<AliExpressShippingOption> getShippingOptions(
            AliExpressProductId productId,
            AliExpressSkuId skuId,
            int quantity,
            String countryIsoCode
    ) {
        validateProductSource(productId, skuId);
        return List.of(
                new AliExpressShippingOption(
                        "CAINIAO_STANDARD",
                        "8-14day",
                        new BigDecimal("2.49"),
                        "USD",
                        "0",
                        null
                ),
                new AliExpressShippingOption(
                        "CAINIAO_SAVER",
                        "15-30day",
                        new BigDecimal("0.99"),
                        "USD",
                        "0",
                        null
                )
        );
    }

    @Override
    public List<AliExpressAddressNode> getAddressProvinces(String countryIsoCode) {
        return List.of(
                new AliExpressAddressNode("222", "Pomorskie"),
                new AliExpressAddressNode("111", "Mazowieckie")
        );
    }

    @Override
    public List<AliExpressAddressNode> getAddressCities(String countryIsoCode, String provinceId) {
        if ("222".equals(provinceId)) {
            return List.of(new AliExpressAddressNode("333", "Gdansk"));
        }
        if ("111".equals(provinceId)) {
            return List.of(new AliExpressAddressNode("444", "Warszawa"));
        }
        return List.of();
    }

    private SandboxAliExpressOrder requireOrder(String aliExpressOrderId) {
        SandboxAliExpressOrder order = orders.get(aliExpressOrderId);
        if (order == null) {
            throw new AliExpressApiException("Sandbox AliExpress order does not exist: " + aliExpressOrderId);
        }
        return order;
    }

    private String placeOrderResponse(SandboxAliExpressOrder order) {
        return """
                {
                  "method": "%s",
                  "aliexpress_trade_buy_placeorder_response": {
                    "result": {
                      "is_success": true,
                      "order_list": {
                        "number": ["%s"]
                      },
                      "out_order_id": "%s"
                    }
                  }
                }
                """.formatted(
                AliExpressDropshippingMethods.PLACE_ORDER,
                order.aliExpressOrderId(),
                order.externalOrderId()
        );
    }

    private String orderDetailsResponse(SandboxAliExpressOrder order) {
        return """
                {
                  "method": "%s",
                  "aliexpress_trade_ds_order_get_response": {
                    "result": {
                      "id": "%s",
                      "order_status": "%s",
                      "logistics_no": "%s",
                      "logistics_service_name": "%s",
                      "country": "%s",
                      "product_items": %s,
                      "created_at": "%s"
                    }
                  }
                }
                """.formatted(
                AliExpressDropshippingMethods.ORDER_DETAILS,
                order.aliExpressOrderId(),
                order.orderStatus(),
                order.trackingNumber(),
                firstLogisticsServiceName(order.items()),
                order.shippingAddress().countryIsoCode(),
                productItemsJson(order.items()),
                order.createdAt()
        );
    }

    private String trackingInfoResponse(SandboxAliExpressOrder order) {
        return """
                {
                  "method": "%s",
                  "request_payload": {
                    "logistics_no": "%s",
                    "origin": "ESCROW",
                    "out_ref": "%s",
                    "service_name": "%s",
                    "to_area": "%s"
                  },
                  "aliexpress_logistics_ds_trackinginfo_query_response": {
                    "result": {
                      "success": true,
                      "logistics_no": "%s",
                      "tracking_number": "%s",
                      "logistics_status": "%s",
                      "details": [
                        {
                          "event_desc": "Sandbox shipment accepted by carrier",
                          "event_date": "%s"
                        }
                      ]
                    }
                  }
                }
                """.formatted(
                AliExpressDropshippingMethods.TRACKING_INFO,
                order.trackingNumber(),
                order.aliExpressOrderId(),
                firstLogisticsServiceName(order.items()),
                order.shippingAddress().countryIsoCode(),
                order.trackingNumber(),
                order.trackingNumber(),
                order.trackingStatus(),
                order.createdAt()
        );
    }

    private String firstLogisticsServiceName(List<AliExpressOrderItem> items) {
        return items.stream()
                .map(AliExpressOrderItem::logisticsServiceName)
                .filter(value -> value != null && !value.isBlank())
                .findFirst()
                .orElse("AliExpress Standard Shipping");
    }

    private String productItemsJson(List<AliExpressOrderItem> items) {
        return items.stream()
                .map(item -> """
                        {
                          "product_id": "%s",
                          "sku_id": "%s",
                          "product_count": %d,
                          "logistics_service_name": "%s"
                        }
                        """.formatted(
                        item.productId().value(),
                        item.skuId().value(),
                        item.quantity(),
                        item.logisticsServiceName()
                ))
                .toList()
                .toString();
    }
}
