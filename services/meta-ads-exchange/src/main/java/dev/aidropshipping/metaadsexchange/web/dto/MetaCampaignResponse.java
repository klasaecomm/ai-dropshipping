package dev.aidropshipping.metaadsexchange.web.dto;

public record MetaCampaignResponse(
        String id,
        String name,
        String objective,
        String status,
        String effectiveStatus,
        String createdTime
) {
}
