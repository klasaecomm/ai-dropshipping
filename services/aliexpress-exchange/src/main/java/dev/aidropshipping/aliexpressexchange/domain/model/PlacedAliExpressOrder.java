package dev.aidropshipping.aliexpressexchange.domain.model;

public record PlacedAliExpressOrder(String aliExpressOrderId, String rawResponse) {

    public PlacedAliExpressOrder {
        if (aliExpressOrderId == null || aliExpressOrderId.isBlank()) {
            throw new IllegalArgumentException("AliExpress order id is required");
        }
    }
}
