package dev.aidropshipping.metaadsexchange.web.dto;

import java.time.Instant;
import java.util.UUID;

public record MetaProductSetResponse(
        UUID id,
        UUID metaAccountId,
        UUID catalogId,
        String metaCatalogId,
        String metaProductSetId,
        String name,
        String filterJson,
        String status,
        String lastError,
        Instant lastSyncedAt,
        Instant deletedAt,
        Instant createdAt,
        Instant updatedAt
) {
}
