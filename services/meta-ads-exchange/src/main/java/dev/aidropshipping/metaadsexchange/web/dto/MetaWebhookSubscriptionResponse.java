package dev.aidropshipping.metaadsexchange.web.dto;

import java.time.Instant;
import java.util.UUID;

public record MetaWebhookSubscriptionResponse(
        UUID id,
        String objectType,
        String callbackUrl,
        String fieldsCsv,
        boolean includeValues,
        String status,
        String lastError,
        Instant createdAt,
        Instant updatedAt
) {
}
