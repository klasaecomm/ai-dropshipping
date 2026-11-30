package dev.aidropshipping.metaadsexchange.web.dto;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.UUID;

public record MetaAudienceResponse(
        UUID id,
        UUID metaAccountId,
        String metaAudienceId,
        String name,
        String description,
        String audienceType,
        String subtype,
        String sourceAudienceId,
        String country,
        BigDecimal ratio,
        Integer retentionDays,
        String operationStatus,
        String deliveryStatus,
        Long approximateCount,
        String status,
        String lastError,
        Instant lastSyncedAt,
        Instant deletedAt,
        Instant createdAt,
        Instant updatedAt
) {
}
