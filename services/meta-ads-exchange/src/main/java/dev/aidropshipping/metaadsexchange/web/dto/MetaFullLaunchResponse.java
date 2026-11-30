package dev.aidropshipping.metaadsexchange.web.dto;

import java.time.Instant;
import java.util.UUID;

public record MetaFullLaunchResponse(
        UUID requestId,
        String status,
        String currentStep,
        String metaCampaignId,
        String metaAdSetIdsJson,
        String metaCreativeIdsJson,
        String metaAdIdsJson,
        String idempotencyKey,
        String compensationStatus,
        String compensationMessage,
        int retryAttempts,
        Instant nextRetryAt,
        Instant lastRetryAt,
        String retryMessage,
        String errorMessage,
        Instant createdAt,
        Instant updatedAt
) {
}
