package dev.aidropshipping.metaadsexchange.web.dto;

import dev.aidropshipping.metaadsexchange.automation.domain.CampaignPreset;
import dev.aidropshipping.metaadsexchange.meta.domain.MetaCampaignType;

import java.util.UUID;

public record MetaCampaignLaunchAcceptedResponse(
        UUID requestId,
        UUID sagaId,
        String campaignName,
        String brandId,
        String productId,
        MetaCampaignType campaignType,
        CampaignPreset preset,
        String status
) {
}
