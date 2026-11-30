package dev.aidropshipping.metaadsexchange.web.dto;

public record MetaAdSetResponse(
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
