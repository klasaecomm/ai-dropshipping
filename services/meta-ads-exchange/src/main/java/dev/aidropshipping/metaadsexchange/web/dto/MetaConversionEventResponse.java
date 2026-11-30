package dev.aidropshipping.metaadsexchange.web.dto;

import java.time.Instant;
import java.util.UUID;

public record MetaConversionEventResponse(
        UUID id,
        UUID metaAccountId,
        String pixelId,
        String eventSourceType,
        String eventSourceChannel,
        String eventName,
        String eventId,
        String status,
        String responsePayload,
        String lastError,
        int retryAttempts,
        Instant nextRetryAt,
        Instant lastRetryAt,
        String retryMessage,
        Instant createdAt,
        Instant updatedAt
) {
}
