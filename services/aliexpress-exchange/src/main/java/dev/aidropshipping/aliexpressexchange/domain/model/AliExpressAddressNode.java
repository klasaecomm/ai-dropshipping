package dev.aidropshipping.aliexpressexchange.domain.model;

public record AliExpressAddressNode(
        String id,
        String name
) {

    public AliExpressAddressNode {
        if (id == null || id.isBlank()) {
            throw new IllegalArgumentException("AliExpress address node id is required");
        }
        if (name == null || name.isBlank()) {
            throw new IllegalArgumentException("AliExpress address node name is required");
        }
    }
}
