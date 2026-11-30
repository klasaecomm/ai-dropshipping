package dev.aidropshipping.metaadsexchange.meta.persistence;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import jakarta.persistence.UniqueConstraint;
import lombok.AccessLevel;
import lombok.Getter;
import lombok.NoArgsConstructor;
import dev.aidropshipping.metaadsexchange.meta.application.MetaCampaignSummary;
import dev.aidropshipping.metaadsexchange.meta.domain.MetaCampaignType;

import java.time.Instant;
import java.util.UUID;

@Entity
@Table(
        name = "meta_campaigns",
        uniqueConstraints = @UniqueConstraint(
                name = "uk_meta_campaigns_account_campaign",
                columnNames = {"ad_account_id", "meta_campaign_id"}
        )
)
@Getter
@NoArgsConstructor(access = AccessLevel.PROTECTED)
public class MetaCampaignEntity {

    @Id
    private UUID id;

    @Column(nullable = false)
    private String adAccountId;

    @Column(nullable = false)
    private String metaCampaignId;

    @Column
    private String name;

    @Column
    private String objective;

    @Column
    private String status;

    @Column
    private String effectiveStatus;

    @Column
    private String createdTime;

    @Column
    private String ownerUserId;

    @Column
    private String brandId;

    @Column
    private String productId;

    @Enumerated(EnumType.STRING)
    @Column
    private MetaCampaignType campaignType;

    @Column(nullable = false)
    private Instant firstSeenAt;

    @Column(nullable = false)
    private Instant lastSyncedAt;

    private MetaCampaignEntity(String adAccountId, String metaCampaignId, Instant now) {
        this.id = UUID.randomUUID();
        this.adAccountId = adAccountId;
        this.metaCampaignId = metaCampaignId;
        this.firstSeenAt = now;
        this.lastSyncedAt = now;
    }

    public static MetaCampaignEntity create(String adAccountId, MetaCampaignSummary summary, Instant now) {
        MetaCampaignEntity entity = new MetaCampaignEntity(adAccountId, summary.id(), now);
        entity.updateFrom(summary, now);
        return entity;
    }

    public void updateFrom(MetaCampaignSummary summary, Instant now) {
        this.name = summary.name();
        this.objective = summary.objective();
        this.status = summary.status();
        this.effectiveStatus = summary.effectiveStatus();
        this.createdTime = summary.createdTime();
        this.lastSyncedAt = now;
    }

    public void attachLaunchMetadata(MetaCampaignLaunchRequestEntity launchRequest) {
        this.ownerUserId = launchRequest.getOwnerUserId();
        this.brandId = launchRequest.getBrandId();
        this.productId = launchRequest.getProductId();
        this.campaignType = launchRequest.getCampaignType();
    }

    public void applyWebhookChange(String name, String status, String effectiveStatus, Instant now) {
        if (hasText(name)) {
            this.name = name;
        }
        if (hasText(status)) {
            this.status = status;
        }
        if (hasText(effectiveStatus)) {
            this.effectiveStatus = effectiveStatus;
        }
        this.lastSyncedAt = now;
    }

    private static boolean hasText(String value) {
        return value != null && !value.isBlank();
    }
}
