package dev.aidropshipping.aliexpressexchange.domain.model;

import java.util.List;

public record DropshippingOrder(
        String externalOrderId,
        CustomerShippingAddress shippingAddress,
        List<DropshippingOrderLine> lines,
        String logisticsServiceName
) {

    public DropshippingOrder {
        if (shippingAddress == null) {
            throw new IllegalArgumentException("Shipping address is required");
        }
        if (lines == null || lines.isEmpty()) {
            throw new IllegalArgumentException("At least one order line is required");
        }
        lines = List.copyOf(lines);
    }
}
