package dev.aidropshipping.metaadsexchange.productcatalog;

public record CentralProductAsset(
        String id,
        String role,
        String assetType,
        String url,
        boolean isPrimary,
        int sortOrder
) {
}
