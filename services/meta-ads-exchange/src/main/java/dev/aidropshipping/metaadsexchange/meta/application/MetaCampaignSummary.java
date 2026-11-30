package dev.aidropshipping.metaadsexchange.meta.application;

public record MetaCampaignSummary(
        String id,
        String name,
        String objective,
        String status,
        String effectiveStatus,
        String createdTime
) {
}
