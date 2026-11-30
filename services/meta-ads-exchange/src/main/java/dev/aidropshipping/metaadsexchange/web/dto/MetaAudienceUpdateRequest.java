package dev.aidropshipping.metaadsexchange.web.dto;

public record MetaAudienceUpdateRequest(
        String name,
        String description,
        Integer retentionDays
) {
}
