package dev.aidropshipping.metaadsexchange.web.dto;

import java.time.Instant;
import java.util.UUID;

public record MetaProductFeedResponse(
        UUID id,
        UUID metaAccountId,
        UUID catalogId,
        String metaCatalogId,
        String metaProductFeedId,
        String name,
        String feedUrl,
        String scheduleJson,
        String status,
        String lastError,
        Instant lastSyncedAt,
        Instant deletedAt,
        Instant createdAt,
        Instant updatedAt
) {
}
