package dev.aidropshipping.metaadsexchange.meta.persistence;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import jakarta.persistence.UniqueConstraint;
import lombok.AccessLevel;
import lombok.Getter;
import lombok.NoArgsConstructor;
import dev.aidropshipping.metaadsexchange.meta.application.MetaAdSetSummary;

import java.time.Instant;
import java.util.UUID;

@Entity
@Table(
        name = "meta_ad_sets",
        uniqueConstraints = @UniqueConstraint(
                name = "uk_meta_ad_sets_account_ad_set",
                columnNames = {"ad_account_id", "meta_ad_set_id"}
        )
)
@Getter
@NoArgsConstructor(access = AccessLevel.PROTECTED)
public class MetaAdSetEntity {

    @Id
    private UUID id;

    @Column(nullable = false)
    private String adAccountId;

    @Column(nullable = false)
    private String metaAdSetId;

    @Column(nullable = false)
    private String metaCampaignId;

    @Column
    private String name;

    @Column
    private String status;

    @Column
    private String effectiveStatus;

    @Column
    private Long dailyBudget;

    @Column
    private Long lifetimeBudget;

    @Column
    private String startTime;

    @Column
    private String endTime;

    @Column(nullable = false)
    private Instant firstSeenAt;

    @Column(nullable = false)
    private Instant lastSyncedAt;

    private MetaAdSetEntity(String adAccountId, String metaAdSetId, String metaCampaignId, Instant now) {
        this.id = UUID.randomUUID();
        this.adAccountId = adAccountId;
        this.metaAdSetId = metaAdSetId;
        this.metaCampaignId = metaCampaignId;
        this.firstSeenAt = now;
        this.lastSyncedAt = now;
    }

    public static MetaAdSetEntity create(String adAccountId, MetaAdSetSummary summary, Instant now) {
        MetaAdSetEntity entity = new MetaAdSetEntity(adAccountId, summary.id(), summary.campaignId(), now);
        entity.updateFrom(summary, now);
        return entity;
    }

    public void updateFrom(MetaAdSetSummary summary, Instant now) {
        this.metaCampaignId = summary.campaignId();
        this.name = summary.name();
        this.status = summary.status();
        this.effectiveStatus = summary.effectiveStatus();
        this.dailyBudget = number(summary.dailyBudget());
        this.lifetimeBudget = number(summary.lifetimeBudget());
        this.startTime = summary.startTime();
        this.endTime = summary.endTime();
        this.lastSyncedAt = now;
    }

    public void applyWebhookChange(String name, String status, String effectiveStatus, Long dailyBudget,
                                   Long lifetimeBudget, Instant now) {
        if (hasText(name)) {
            this.name = name;
        }
        if (hasText(status)) {
            this.status = status;
        }
        if (hasText(effectiveStatus)) {
            this.effectiveStatus = effectiveStatus;
        }
        if (dailyBudget != null) {
            this.dailyBudget = dailyBudget;
        }
        if (lifetimeBudget != null) {
            this.lifetimeBudget = lifetimeBudget;
        }
        this.lastSyncedAt = now;
    }

    private static Long number(String value) {
        if (value == null || value.isBlank()) {
            return null;
        }
        try {
            return Long.valueOf(value);
        } catch (NumberFormatException _) {
            return null;
        }
    }

    private static boolean hasText(String value) {
        return value != null && !value.isBlank();
    }
}
