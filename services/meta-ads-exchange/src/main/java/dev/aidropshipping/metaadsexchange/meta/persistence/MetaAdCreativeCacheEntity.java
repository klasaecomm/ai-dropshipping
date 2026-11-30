package dev.aidropshipping.metaadsexchange.meta.persistence;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import jakarta.persistence.UniqueConstraint;
import lombok.AccessLevel;
import lombok.Getter;
import lombok.NoArgsConstructor;
import dev.aidropshipping.metaadsexchange.meta.application.MetaAdSummary;

import java.time.Instant;
import java.util.UUID;

@Entity
@Table(
        name = "meta_ad_creatives_cache",
        uniqueConstraints = @UniqueConstraint(
                name = "uk_meta_ad_creatives_cache_account_creative",
                columnNames = {"ad_account_id", "meta_creative_id"}
        )
)
@Getter
@NoArgsConstructor(access = AccessLevel.PROTECTED)
public class MetaAdCreativeCacheEntity {

    @Id
    private UUID id;

    @Column(nullable = false)
    private String adAccountId;

    @Column(nullable = false)
    private String metaCreativeId;

    @Column
    private String pageId;

    @Column
    private String pageName;

    @Column
    private String format;

    @Column
    private String headline;

    @Column(length = 1000)
    private String primaryText;

    @Column(length = 1000)
    private String description;

    @Column
    private String cta;

    @Column(length = 2000)
    private String landingUrl;

    @Column(length = 2000)
    private String imageUrl;

    @Column(length = 2000)
    private String thumbnailUrl;

    @Column
    private String videoId;

    @Column
    private String objectStoryId;

    @Column
    private String effectiveObjectStoryId;

    @Column(length = 2000)
    private String previewShareableLink;

    @Column(length = 8000)
    private String objectStorySpecJson;

    @Column(nullable = false)
    private Instant firstSeenAt;

    @Column(nullable = false)
    private Instant lastSyncedAt;

    private MetaAdCreativeCacheEntity(String adAccountId, String metaCreativeId, Instant now) {
        this.id = UUID.randomUUID();
        this.adAccountId = adAccountId;
        this.metaCreativeId = metaCreativeId;
        this.firstSeenAt = now;
        this.lastSyncedAt = now;
    }

    public static MetaAdCreativeCacheEntity createFromAd(String adAccountId, MetaAdSummary summary, Instant now) {
        MetaAdCreativeCacheEntity entity = new MetaAdCreativeCacheEntity(adAccountId, summary.creativeId(), now);
        entity.updateFromAd(summary, now);
        return entity;
    }

    public void updateFromAd(MetaAdSummary summary, Instant now) {
        this.thumbnailUrl = firstText(summary.creativeThumbnailUrl(), this.thumbnailUrl);
        this.imageUrl = firstText(summary.creativeImageUrl(), this.imageUrl);
        this.effectiveObjectStoryId = firstText(summary.effectiveObjectStoryId(), this.effectiveObjectStoryId);
        this.objectStoryId = firstText(summary.objectStoryId(), this.objectStoryId);
        this.landingUrl = firstText(summary.linkUrl(), this.landingUrl);
        this.previewShareableLink = firstText(summary.previewShareableLink(), this.previewShareableLink);
        this.lastSyncedAt = now;
    }

    public void mergeLocalCreative(MetaCreativeEntity creative, Instant now) {
        if (creative == null) {
            return;
        }
        this.format = creative.getFormat() != null ? creative.getFormat().name() : this.format;
        this.headline = firstText(creative.getHeadline(), this.headline);
        this.primaryText = firstText(creative.getPrimaryText(), this.primaryText);
        this.description = firstText(creative.getDescription(), this.description);
        this.cta = firstText(creative.getCta(), this.cta);
        this.landingUrl = firstText(creative.getLandingUrl(), this.landingUrl);
        this.objectStorySpecJson = firstText(creative.getObjectStorySpecJson(), this.objectStorySpecJson);
        this.lastSyncedAt = now;
    }

    public void mergeEditedCreative(
            String objectStorySpecJson,
            String headline,
            String primaryText,
            String description,
            String cta,
            String landingUrl,
            Instant now
    ) {
        this.objectStorySpecJson = firstText(objectStorySpecJson, this.objectStorySpecJson);
        this.headline = firstText(headline, this.headline);
        this.primaryText = firstText(primaryText, this.primaryText);
        this.description = firstText(description, this.description);
        this.cta = firstText(cta, this.cta);
        this.landingUrl = firstText(landingUrl, this.landingUrl);
        this.lastSyncedAt = now;
    }

    private static String firstText(String candidate, String fallback) {
        return hasText(candidate) ? candidate : fallback;
    }

    private static boolean hasText(String value) {
        return value != null && !value.isBlank();
    }
}
