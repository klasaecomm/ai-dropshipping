package dev.aidropshipping.metaadsexchange.web.dto;

import java.time.Instant;
import java.util.UUID;

public record MetaProductFeedUploadResponse(
        UUID id,
        UUID metaAccountId,
        UUID catalogId,
        UUID productFeedId,
        String metaCatalogId,
        String metaProductFeedId,
        String metaUploadId,
        String uploadStatus,
        Long rowsReceived,
        Long rowsProcessed,
        Long rowsInvalid,
        Long itemsInserted,
        Long itemsUpdated,
        Long itemsDeleted,
        String startedAtText,
        String endedAtText,
        String status,
        String lastError,
        Instant lastPolledAt,
        Instant createdAt,
        Instant updatedAt
) {
}
