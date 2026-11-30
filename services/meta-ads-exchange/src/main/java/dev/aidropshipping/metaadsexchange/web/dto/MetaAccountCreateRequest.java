package dev.aidropshipping.metaadsexchange.web.dto;

public record MetaAccountCreateRequest(
        String name,
        String metaAccountId,
        String businessId,
        String currency,
        String timezone,
        String pixelId,
        String pageId,
        String accessToken
) {
    public MetaAccountCreateRequest(
            String name,
            String metaAccountId,
            String businessId,
            String currency,
            String timezone,
            String pixelId,
            String accessToken
    ) {
        this(name, metaAccountId, businessId, currency, timezone, pixelId, null, accessToken);
    }
}
