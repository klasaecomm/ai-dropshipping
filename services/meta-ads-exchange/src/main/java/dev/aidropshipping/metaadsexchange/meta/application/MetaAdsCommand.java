package dev.aidropshipping.metaadsexchange.meta.application;

import dev.aidropshipping.metaadsexchange.automation.domain.CampaignPreset;

import java.util.List;
import java.util.UUID;

public record MetaAdsCommand(
        String eventId,
        String ownerUserId,
        String idempotencyKey,
        UUID metaAccountId,
        MetaAdsCommandType type,
        String campaignName,
        CampaignPreset preset,
        String adSetId,
        String adId,
        Long dailyBudget,
        String creativeId,
        List<String> countryCodes,
        String sourceCampaignId,
        Long expectedDailyBudget
) {
    public MetaAdsCommand(String eventId, String ownerUserId, String idempotencyKey, UUID metaAccountId,
            MetaAdsCommandType type, String campaignName, CampaignPreset preset, String adSetId, String adId,
            Long dailyBudget, String creativeId, List<String> countryCodes, String sourceCampaignId) {
        this(eventId,ownerUserId,idempotencyKey,metaAccountId,type,campaignName,preset,adSetId,adId,
                dailyBudget,creativeId,countryCodes,sourceCampaignId,null);
    }
    public MetaAdsCommand(
            String eventId,
            String ownerUserId,
            String idempotencyKey,
            UUID metaAccountId,
            MetaAdsCommandType type,
            String campaignName,
            CampaignPreset preset,
            String adSetId,
            String adId,
            Long dailyBudget,
            String creativeId,
            List<String> countryCodes
    ) {
        this(eventId, ownerUserId, idempotencyKey, metaAccountId, type, campaignName, preset, adSetId, adId,
                dailyBudget, creativeId, countryCodes, null);
    }
}
