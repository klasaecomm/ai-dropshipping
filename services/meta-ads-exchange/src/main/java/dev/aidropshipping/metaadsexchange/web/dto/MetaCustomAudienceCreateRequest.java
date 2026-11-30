package dev.aidropshipping.metaadsexchange.web.dto;

public record MetaCustomAudienceCreateRequest(
        String name,
        String description,
        String subtype,
        Integer retentionDays,
        String customerFileSource
) {
}
