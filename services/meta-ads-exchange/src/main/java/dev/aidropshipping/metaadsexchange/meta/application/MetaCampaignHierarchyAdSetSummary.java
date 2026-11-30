package dev.aidropshipping.metaadsexchange.meta.application;

import java.util.List;

public record MetaCampaignHierarchyAdSetSummary(
        MetaAdSetSummary adSet,
        List<MetaCampaignHierarchyAdSummary> ads
) {
}
