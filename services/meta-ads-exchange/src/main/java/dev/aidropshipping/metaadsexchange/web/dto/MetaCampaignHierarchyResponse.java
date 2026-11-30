package dev.aidropshipping.metaadsexchange.web.dto;

import java.util.List;

public record MetaCampaignHierarchyResponse(
        MetaManagedCampaignResponse campaign,
        List<MetaCampaignHierarchyAdSetResponse> adSets,
        List<MetaCampaignHierarchyAdResponse> unassignedAds,
        int adSetCount,
        int adCount,
        int creativeCount,
        String lastSyncedAt
) {
}
