package dev.aidropshipping.metaadsexchange.web.dto;

import java.util.List;

public record MetaCampaignHierarchyAdSetResponse(
        MetaAdSetResponse adSet,
        List<MetaCampaignHierarchyAdResponse> ads
) {
}
