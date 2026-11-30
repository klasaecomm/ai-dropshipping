package dev.aidropshipping.metaadsexchange.web.dto;

public record MetaCatalogCreateRequest(
        String name,
        String businessId,
        String vertical
) {
}
