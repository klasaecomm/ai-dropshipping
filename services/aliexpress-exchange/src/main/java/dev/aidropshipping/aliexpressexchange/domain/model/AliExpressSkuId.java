package dev.aidropshipping.aliexpressexchange.domain.model;

public record AliExpressSkuId(String value) {

    public AliExpressSkuId {
        if (value == null || value.isBlank()) {
            throw new IllegalArgumentException("AliExpress SKU id is required");
        }
    }
}
