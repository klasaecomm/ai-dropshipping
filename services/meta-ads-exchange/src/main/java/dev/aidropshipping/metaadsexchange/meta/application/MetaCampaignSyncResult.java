package dev.aidropshipping.metaadsexchange.meta.application;

import java.util.List;

public record MetaCampaignSyncResult(
        String adAccountId,
        int refreshedCampaigns,
        int refreshedAdSets,
        int refreshedAds,
        int refreshedInsightRows,
        List<String> failedSections
) {

    public MetaCampaignSyncResult {
        failedSections = failedSections != null ? List.copyOf(failedSections) : List.of();
    }

    public boolean hasFailures() {
        return !failedSections.isEmpty();
    }
}
