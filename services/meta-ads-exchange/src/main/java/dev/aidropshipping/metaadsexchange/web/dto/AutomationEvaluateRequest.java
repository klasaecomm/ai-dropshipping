package dev.aidropshipping.metaadsexchange.web.dto;

import dev.aidropshipping.metaadsexchange.automation.domain.RuleThresholds;

import java.time.Instant;
import java.time.LocalDate;
import java.util.List;

public record AutomationEvaluateRequest(
        LocalDate dateFrom,
        LocalDate dateTo,
        String metaCampaignId,
        String metaAdsetId,
        String metaAdId,
        List<String> expansionCountryCodes,
        Instant expiresAt,
        RuleThresholds thresholds
) {
}
