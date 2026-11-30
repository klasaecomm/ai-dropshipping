package dev.aidropshipping.metaadsexchange.web.dto;

import java.time.Instant;
import java.util.UUID;

public record MetaAssetResponse(
        UUID id,
        UUID metaAccountId,
        String storagePath,
        String originalFilename,
        String mimeType,
        Long sizeBytes,
        String checksum,
        String type,
        String metaImageHash,
        String metaVideoId,
        String status,
        String errorMessage,
        Instant createdAt,
        Instant updatedAt
) {
}
