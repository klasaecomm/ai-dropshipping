package dev.aidropshipping.aliexpressexchange.domain.model;

import java.util.List;

public record AliExpressOrderRequest(
        String externalOrderId,
        CustomerShippingAddress shippingAddress,
        List<AliExpressOrderItem> items
) {

    public AliExpressOrderRequest {
        if (externalOrderId == null || externalOrderId.isBlank()) {
            throw new IllegalArgumentException("External order id is required");
        }
        if (shippingAddress == null) {
            throw new IllegalArgumentException("Shipping address is required");
        }
        if (items == null || items.isEmpty()) {
            throw new IllegalArgumentException("At least one AliExpress item is required");
        }
        items = List.copyOf(items);
    }
}
