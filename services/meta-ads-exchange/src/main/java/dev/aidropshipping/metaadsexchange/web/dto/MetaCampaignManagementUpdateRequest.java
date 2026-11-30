package dev.aidropshipping.metaadsexchange.web.dto;

public record MetaCampaignManagementUpdateRequest(
        String name,
        String status,
        Long dailyBudget,
        Long lifetimeBudget,
        Long spendCap
) {
}
