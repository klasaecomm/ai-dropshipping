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
        name = "meta_ads",
        uniqueConstraints = @UniqueConstraint(
                name = "uk_meta_ads_account_ad",
                columnNames = {"ad_account_id", "meta_ad_id"}
        )
)
@Getter
@NoArgsConstructor(access = AccessLevel.PROTECTED)
public class MetaAdEntity {

    @Id
    private UUID id;

    @Column(nullable = false)
    private String adAccountId;

    @Column(nullable = false)
    private String metaAdId;

    @Column(nullable = false)
    private String metaCampaignId;

    @Column
    private String metaAdSetId;

    @Column
    private String creativeId;

    @Column(length = 2000)
    private String creativeThumbnailUrl;

    @Column(length = 2000)
    private String creativeImageUrl;

    @Column
    private String effectiveObjectStoryId;

    @Column
    private String objectStoryId;

    @Column(length = 2000)
    private String linkUrl;

    @Column(length = 2000)
    private String objectUrl;

    @Column(length = 2000)
    private String previewShareableLink;

    @Column
    private String name;

    @Column
    private String status;

    @Column
    private String effectiveStatus;

    @Column(nullable = false)
    private Instant firstSeenAt;

    @Column(nullable = false)
    private Instant lastSyncedAt;

    private MetaAdEntity(String adAccountId, String metaAdId, String metaCampaignId, Instant now) {
        this.id = UUID.randomUUID();
        this.adAccountId = adAccountId;
        this.metaAdId = metaAdId;
        this.metaCampaignId = metaCampaignId;
        this.firstSeenAt = now;
        this.lastSyncedAt = now;
    }

    public static MetaAdEntity create(String adAccountId, MetaAdSummary summary, Instant now) {
        MetaAdEntity entity = new MetaAdEntity(adAccountId, summary.id(), summary.campaignId(), now);
        entity.updateFrom(summary, now);
        return entity;
    }

    public void updateFrom(MetaAdSummary summary, Instant now) {
        this.metaCampaignId = summary.campaignId();
        this.metaAdSetId = summary.adSetId();
        this.creativeId = summary.creativeId();
        this.creativeThumbnailUrl = summary.creativeThumbnailUrl();
        this.creativeImageUrl = summary.creativeImageUrl();
        this.effectiveObjectStoryId = summary.effectiveObjectStoryId();
        this.objectStoryId = summary.objectStoryId();
        this.linkUrl = summary.linkUrl();
        this.objectUrl = summary.objectUrl();
        this.previewShareableLink = summary.previewShareableLink();
        this.name = summary.name();
        this.status = summary.status();
        this.effectiveStatus = summary.effectiveStatus();
        this.lastSyncedAt = now;
    }

    public void applyWebhookChange(String name, String status, String effectiveStatus, String creativeId, Instant now) {
        if (hasText(name)) {
            this.name = name;
        }
        if (hasText(status)) {
            this.status = status;
        }
        if (hasText(effectiveStatus)) {
            this.effectiveStatus = effectiveStatus;
        }
        if (hasText(creativeId)) {
            this.creativeId = creativeId;
        }
        this.lastSyncedAt = now;
    }

    private static boolean hasText(String value) {
        return value != null && !value.isBlank();
    }
}
