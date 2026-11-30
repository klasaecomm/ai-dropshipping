package dev.aidropshipping.metaadsexchange.web.dto;

import java.util.List;

public record MetaCatalogProductBatchRequest(
        List<MetaCatalogProductBatchItemRequest> requests
) {
}
