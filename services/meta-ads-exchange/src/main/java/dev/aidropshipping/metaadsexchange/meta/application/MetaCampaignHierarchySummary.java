package dev.aidropshipping.metaadsexchange.meta.application;

import java.util.List;

public record MetaCampaignHierarchySummary(
        MetaManagedCampaignSummary campaign,
        List<MetaCampaignHierarchyAdSetSummary> adSets,
        List<MetaCampaignHierarchyAdSummary> unassignedAds,
        int adSetCount,
        int adCount,
        int creativeCount,
        String lastSyncedAt
) {
}
