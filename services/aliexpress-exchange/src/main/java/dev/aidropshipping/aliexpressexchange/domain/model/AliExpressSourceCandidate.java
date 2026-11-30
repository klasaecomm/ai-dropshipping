package dev.aidropshipping.aliexpressexchange.domain.model;

public record AliExpressSourceCandidate(
        Long sourceId,
        LocalProductId localProductId,
        AliExpressSourceType type,
        int priority,
        AliExpressProductId aliExpressProductId,
        AliExpressSkuId aliExpressSkuId,
        String logisticsServiceName,
        boolean enabled,
        String notes
) {

    public AliExpressSourceCandidate {
        if (localProductId == null) {
            throw new IllegalArgumentException("Local product id is required");
        }
        if (type == null) {
            throw new IllegalArgumentException("AliExpress source type is required");
        }
        if (priority <= 0) {
            throw new IllegalArgumentException("AliExpress source priority must be greater than zero");
        }
        if (aliExpressProductId == null) {
            throw new IllegalArgumentException("AliExpress product id is required");
        }
        if (aliExpressSkuId == null) {
            throw new IllegalArgumentException("AliExpress SKU id is required");
        }
    }

    public boolean primary() {
        return type == AliExpressSourceType.PRIMARY;
    }
}
