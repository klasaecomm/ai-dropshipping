package dev.aidropshipping.metaadsexchange.web.dto;

public record MetaAdManagementUpdateRequest(
        String name,
        String status,
        String primaryText,
        String headline,
        String description,
        String linkUrl,
        String callToActionType
) {
}
