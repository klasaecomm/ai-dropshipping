package dev.aidropshipping.metaadsexchange.saga.application;

import dev.aidropshipping.metaadsexchange.automation.domain.CampaignPreset;
import dev.aidropshipping.metaadsexchange.meta.domain.MetaCampaignType;

import java.util.UUID;

public record CampaignLaunchRequestedPayload(
        UUID requestId,
        UUID sagaId,
        String ownerUserId,
        UUID metaAccountId,
        String campaignName,
        String brandId,
        String productId,
        MetaCampaignType campaignType,
        CampaignPreset preset
) {
}
