package dev.aidropshipping.metaadsexchange.web.dto;

import java.time.Instant;
import java.util.UUID;

public record MetaAccountResponse(
        UUID id,
        String ownerUserId,
        String name,
        String metaAccountId,
        String metaAccountName,
        String businessId,
        String currency,
        String timezone,
        String pixelId,
        String pageId,
        String status,
        String tokenStatus,
        Instant lastHealthCheckedAt,
        String lastError,
        Instant createdAt,
        Instant updatedAt
) {
}
