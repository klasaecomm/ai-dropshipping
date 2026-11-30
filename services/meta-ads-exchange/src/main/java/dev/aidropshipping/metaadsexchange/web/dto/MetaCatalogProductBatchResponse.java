package dev.aidropshipping.metaadsexchange.web.dto;

import java.time.Instant;
import java.util.UUID;

public record MetaCatalogProductBatchResponse(
        UUID id,
        UUID metaAccountId,
        UUID catalogId,
        String metaCatalogId,
        Integer requestCount,
        String status,
        String lastError,
        Instant createdAt,
        Instant updatedAt
) {
}
