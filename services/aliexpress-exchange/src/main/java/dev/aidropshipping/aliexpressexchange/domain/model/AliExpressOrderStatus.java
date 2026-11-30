package dev.aidropshipping.aliexpressexchange.domain.model;

public record AliExpressOrderStatus(String aliExpressOrderId, String status, String rawResponse) {

    public AliExpressOrderStatus {
        if (aliExpressOrderId == null || aliExpressOrderId.isBlank()) {
            throw new IllegalArgumentException("AliExpress order id is required");
        }
        if (status == null || status.isBlank()) {
            throw new IllegalArgumentException("AliExpress order status is required");
        }
    }
}
