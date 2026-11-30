package dev.aidropshipping.metaadsexchange.web.dto;

import java.time.Instant;
import java.util.UUID;

public record MetaCatalogProductResponse(
        UUID id,
        UUID metaAccountId,
        UUID catalogId,
        String metaCatalogId,
        String metaProductItemId,
        String retailerId,
        String name,
        String availability,
        String condition,
        String price,
        String currency,
        String url,
        String imageUrl,
        String brand,
        String status,
        String lastError,
        Instant lastSyncedAt,
        Instant deletedAt,
        Instant createdAt,
        Instant updatedAt
) {
}
