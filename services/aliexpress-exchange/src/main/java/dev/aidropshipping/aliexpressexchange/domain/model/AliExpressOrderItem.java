package dev.aidropshipping.aliexpressexchange.domain.model;

public record AliExpressOrderItem(
        AliExpressProductId productId,
        AliExpressSkuId skuId,
        int quantity,
        String logisticsServiceName
) {

    public AliExpressOrderItem {
        if (productId == null) {
            throw new IllegalArgumentException("AliExpress product id is required");
        }
        if (skuId == null) {
            throw new IllegalArgumentException("AliExpress SKU id is required");
        }
        if (quantity <= 0) {
            throw new IllegalArgumentException("Quantity must be greater than zero");
        }
    }
}
