package dev.aidropshipping.metaadsexchange.web.dto;

import dev.aidropshipping.metaadsexchange.automation.domain.RuleAction;
import dev.aidropshipping.metaadsexchange.automation.persistence.AutomationSeverity;

import java.time.Instant;

/**
 * Propozycja zgłoszona z zewnątrz (np. opinia AI o reklamie). Nie przechodzi przez silnik
 * reguł; przy zatwierdzeniu wykonuje się tak samo, jak propozycja z reguł.
 */
public record AutomationSubmitRecommendationRequest(
        RuleAction action,
        AutomationSeverity severity,
        String moduleName,
        String reason,
        String metaCampaignId,
        String metaAdsetId,
        String metaAdId,
        String productId,
        String brandId,
        Instant expiresAt
) {
}
