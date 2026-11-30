package dev.aidropshipping.metaadsexchange.web.dto;

public record MetaCatalogProductBatchItemRequest(
        String operation,
        String retailerId,
        MetaCatalogProductCreateRequest product
) {
}
