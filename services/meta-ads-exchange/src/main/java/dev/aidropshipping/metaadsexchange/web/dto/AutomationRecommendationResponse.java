package dev.aidropshipping.metaadsexchange.web.dto;

import dev.aidropshipping.metaadsexchange.automation.domain.RuleAction;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.List;
import java.util.UUID;

public record AutomationRecommendationResponse(
        UUID id,
        UUID metaAccountId,
        UUID qualitySnapshotId,
        RuleAction action,
        String status,
        String severity,
        String moduleName,
        String reason,
        BigDecimal multiplier,
        String metaCampaignId,
        String metaAdsetId,
        String metaAdId,
        String countryCode,
        List<String> expansionCountryCodes,
        String productId,
        String brandId,
        Instant expiresAt,
        String lastError,
        Instant createdAt,
        Instant updatedAt,
        Long qualitySnapshotRevision,
        String source
) {
}
