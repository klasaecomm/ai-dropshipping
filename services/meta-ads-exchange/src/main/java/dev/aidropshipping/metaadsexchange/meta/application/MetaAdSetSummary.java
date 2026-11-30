package dev.aidropshipping.metaadsexchange.meta.application;

public record MetaAdSetSummary(
        String id,
        String campaignId,
        String name,
        String status,
        String effectiveStatus,
        String dailyBudget,
        String lifetimeBudget,
        String startTime,
        String endTime
) {
}
