package dev.aidropshipping.metaadsexchange.web.dto;

public record MetaCampaignHierarchyAdResponse(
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
        String previewShareableLink,
        MetaAdCreativeCacheResponse creative
) {
}
