package dev.aidropshipping.aliexpressexchange.domain.model;

public record DropshippingOrderLine(
        LocalProductId localProductId,
        int quantity,
        AliExpressSourcePreference sourcePreference,
        Long sourceId
) {

    public DropshippingOrderLine(LocalProductId localProductId, int quantity) {
        this(localProductId, quantity, AliExpressSourcePreference.ALLOW_BACKUP, null);
    }

    public DropshippingOrderLine {
        if (localProductId == null) {
            throw new IllegalArgumentException("Local product id is required");
        }
        if (quantity <= 0) {
            throw new IllegalArgumentException("Quantity must be greater than zero");
        }
        if (sourcePreference == null) {
            sourcePreference = AliExpressSourcePreference.ALLOW_BACKUP;
        }
        if (sourcePreference == AliExpressSourcePreference.FORCE_SOURCE && sourceId == null) {
            throw new IllegalArgumentException("Source id is required when source preference is FORCE_SOURCE");
        }
    }
}
