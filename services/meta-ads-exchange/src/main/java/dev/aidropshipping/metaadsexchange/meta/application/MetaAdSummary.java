package dev.aidropshipping.metaadsexchange.meta.application;

public record MetaAdSummary(
        String id,
        String campaignId,
        String adSetId,
        String name,
        String status,
        String effectiveStatus,
        String creativeId,
        String creativeThumbnailUrl,
        String creativeImageUrl,
        String effectiveObjectStoryId,
        String objectStoryId,
        String linkUrl,
        String objectUrl,
        String previewShareableLink
) {
}
