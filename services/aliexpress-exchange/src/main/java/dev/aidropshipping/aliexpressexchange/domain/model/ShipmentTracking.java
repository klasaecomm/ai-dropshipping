package dev.aidropshipping.aliexpressexchange.domain.model;

public record ShipmentTracking(
        String aliExpressOrderId,
        String trackingNumber,
        String statusDescription,
        String rawResponse
) {

    public ShipmentTracking {
        if (aliExpressOrderId == null || aliExpressOrderId.isBlank()) {
            throw new IllegalArgumentException("AliExpress order id is required");
        }
        if (trackingNumber == null || trackingNumber.isBlank()) {
            throw new IllegalArgumentException("Tracking number is required");
        }
    }
}
