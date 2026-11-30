package dev.aidropshipping.metaadsexchange.meta.application;

import java.util.List;

public record MetaCampaignDetailsRefreshResult(
        MetaManagedCampaignSummary campaign,
        List<MetaAdSetSummary> adSets,
        List<MetaAdSummary> ads
) {
}
