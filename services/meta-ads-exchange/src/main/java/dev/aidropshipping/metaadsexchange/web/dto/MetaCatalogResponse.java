package dev.aidropshipping.metaadsexchange.web.dto;

import java.time.Instant;
import java.util.UUID;

public record MetaCatalogResponse(
        UUID id,
        UUID metaAccountId,
        String businessId,
        String metaCatalogId,
        String name,
        String vertical,
        String status,
        String lastError,
        Instant lastSyncedAt,
        Instant deletedAt,
        Instant createdAt,
        Instant updatedAt
) {
}
