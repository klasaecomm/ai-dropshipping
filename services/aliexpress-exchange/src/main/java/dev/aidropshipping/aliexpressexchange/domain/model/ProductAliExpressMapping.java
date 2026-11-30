package dev.aidropshipping.aliexpressexchange.domain.model;

public record ProductAliExpressMapping(
        LocalProductId localProductId,
        AliExpressProductId aliExpressProductId,
        AliExpressSkuId aliExpressSkuId
) {

    public ProductAliExpressMapping {
        if (localProductId == null) {
            throw new IllegalArgumentException("Local product id is required");
        }
        if (aliExpressProductId == null) {
            throw new IllegalArgumentException("AliExpress product id is required");
        }
        if (aliExpressSkuId == null) {
            throw new IllegalArgumentException("AliExpress SKU id is required");
        }
    }
}
