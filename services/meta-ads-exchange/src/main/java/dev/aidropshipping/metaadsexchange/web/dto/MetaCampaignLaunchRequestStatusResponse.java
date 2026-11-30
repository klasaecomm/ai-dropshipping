package dev.aidropshipping.metaadsexchange.web.dto;

import dev.aidropshipping.metaadsexchange.automation.domain.CampaignPreset;
import dev.aidropshipping.metaadsexchange.meta.domain.MetaCampaignType;

import java.time.Instant;
import java.util.UUID;

public record MetaCampaignLaunchRequestStatusResponse(
        UUID requestId,
        String campaignName,
        String brandId,
        String productId,
        MetaCampaignType campaignType,
        CampaignPreset preset,
        String status,
        String metaCampaignId,
        String errorMessage,
        Instant createdAt,
        Instant updatedAt
) {
}
