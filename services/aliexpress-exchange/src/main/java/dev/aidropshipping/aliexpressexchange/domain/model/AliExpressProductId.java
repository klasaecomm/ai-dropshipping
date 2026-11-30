package dev.aidropshipping.aliexpressexchange.domain.model;

public record AliExpressProductId(String value) {

    public AliExpressProductId {
        if (value == null || value.isBlank()) {
            throw new IllegalArgumentException("AliExpress product id is required");
        }
    }
}
