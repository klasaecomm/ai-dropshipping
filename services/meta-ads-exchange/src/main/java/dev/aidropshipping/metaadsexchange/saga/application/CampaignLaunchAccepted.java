package dev.aidropshipping.metaadsexchange.saga.application;

import dev.aidropshipping.metaadsexchange.automation.domain.CampaignPreset;
import dev.aidropshipping.metaadsexchange.meta.domain.MetaCampaignType;

import java.util.UUID;

public record CampaignLaunchAccepted(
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
