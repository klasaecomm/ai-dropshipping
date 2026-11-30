package dev.aidropshipping.metaadsexchange.web.dto;

public record MetaProductFeedCreateRequest(
        String name,
        String feedUrl,
        String scheduleJson
) {
}
