package dev.aidropshipping.metaadsexchange.web.dto;

public record MetaAdSetManagementUpdateRequest(
        String name,
        String status,
        Long dailyBudget,
        Long lifetimeBudget
) {
}
