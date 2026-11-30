package dev.aidropshipping.metaadsexchange.web.dto;

import java.util.List;

public record MetaCampaignDetailsRefreshResponse(
        MetaManagedCampaignResponse campaign,
        List<MetaAdSetResponse> adSets,
        List<MetaAdResponse> ads
) {
}
