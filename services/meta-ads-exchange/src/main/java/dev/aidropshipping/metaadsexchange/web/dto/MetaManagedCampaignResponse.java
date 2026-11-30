package dev.aidropshipping.metaadsexchange.web.dto;

import dev.aidropshipping.metaadsexchange.meta.application.MetaCampaignBusinessBinding;

public record MetaManagedCampaignResponse(
        String id,
        String name,
        String objective,
        String status,
        String effectiveStatus,
        String dailyBudget,
        String lifetimeBudget,
        String spendCap,
        String createdTime,
        String updatedTime,
        MetaCampaignBusinessBinding businessBinding
) {
}
