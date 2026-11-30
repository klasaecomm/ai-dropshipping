package dev.aidropshipping.metaadsexchange.web.dto;

public record MetaAccountUpdateRequest(
        String name,
        String metaAccountId,
        String businessId,
        String currency,
        String timezone,
        String pixelId,
        String pageId,
        String accessToken
) {
}
