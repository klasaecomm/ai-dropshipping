package dev.aidropshipping.metaadsexchange.web.dto;

import java.time.Instant;
import java.util.UUID;

public record MetaAudienceUserUploadResponse(
        UUID id,
        UUID metaAccountId,
        String metaAudienceId,
        String schemaFields,
        int userCount,
        String status,
        String responsePayload,
        String lastError,
        Instant createdAt,
        Instant updatedAt
) {
}
