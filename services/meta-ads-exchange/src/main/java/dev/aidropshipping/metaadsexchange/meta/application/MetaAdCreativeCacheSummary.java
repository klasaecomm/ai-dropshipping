package dev.aidropshipping.metaadsexchange.meta.application;

public record MetaAdCreativeCacheSummary(
        String id,
        String pageId,
        String pageName,
        String format,
        String headline,
        String primaryText,
        String description,
        String cta,
        String landingUrl,
        String imageUrl,
        String thumbnailUrl,
        String videoId,
        String objectStoryId,
        String effectiveObjectStoryId,
        String previewShareableLink,
        String objectStorySpecJson,
        String lastSyncedAt
) {
}
