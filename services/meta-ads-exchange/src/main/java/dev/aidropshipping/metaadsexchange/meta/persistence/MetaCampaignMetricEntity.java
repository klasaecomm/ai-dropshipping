package dev.aidropshipping.metaadsexchange.meta.persistence;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import jakarta.persistence.UniqueConstraint;
import lombok.AccessLevel;
import lombok.Getter;
import lombok.NoArgsConstructor;
import dev.aidropshipping.metaadsexchange.meta.application.MetaInsightsSummary;

import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.time.format.DateTimeParseException;
import java.util.UUID;

@Entity
@Table(
        name = "meta_campaign_metrics",
        uniqueConstraints = @UniqueConstraint(
                name = "uk_meta_campaign_metrics_account_campaign_dates",
                columnNames = {"ad_account_id", "meta_campaign_id", "date_start", "date_stop"}
        )
)
@Getter
@NoArgsConstructor(access = AccessLevel.PROTECTED)
public class MetaCampaignMetricEntity {

    @Id
    private UUID id;

    @Column(nullable = false)
    private String adAccountId;

    @Column(nullable = false)
    private String metaCampaignId;

    @Column
    private String campaignName;

    @Column(nullable = false)
    private LocalDate dateStart;

    @Column(nullable = false)
    private LocalDate dateStop;

    @Column(precision = 19, scale = 6)
    private BigDecimal spend;

    @Column
    private Long impressions;

    @Column
    private Long reach;

    @Column(precision = 19, scale = 6)
    private BigDecimal frequency;

    @Column
    private Long clicks;

    @Column(precision = 19, scale = 6)
    private BigDecimal cpc;

    @Column(precision = 19, scale = 6)
    private BigDecimal cpm;

    @Column(precision = 19, scale = 6)
    private BigDecimal ctr;

    @Column(precision = 19, scale = 6)
    private BigDecimal purchases;

    @Column(precision = 19, scale = 6)
    private BigDecimal purchaseValue;

    @Column(precision = 19, scale = 6)
    private BigDecimal purchaseRoas;

    @Column(precision = 19, scale = 6)
    private BigDecimal websitePurchaseRoas;

    @Column(nullable = false)
    private Instant firstSeenAt;

    @Column(nullable = false)
    private Instant lastSyncedAt;

    private MetaCampaignMetricEntity(String adAccountId, MetaInsightsSummary summary, Instant now) {
        this.id = UUID.randomUUID();
        this.adAccountId = adAccountId;
        this.metaCampaignId = summary.campaignId();
        this.dateStart = date(summary.dateStart());
        this.dateStop = date(summary.dateStop());
        this.firstSeenAt = now;
        this.lastSyncedAt = now;
    }

    public static MetaCampaignMetricEntity create(String adAccountId, MetaInsightsSummary summary, Instant now) {
        MetaCampaignMetricEntity entity = new MetaCampaignMetricEntity(adAccountId, summary, now);
        entity.updateFrom(summary, now);
        return entity;
    }

    public void updateFrom(MetaInsightsSummary summary, Instant now) {
        this.campaignName = summary.campaignName();
        this.spend = decimal(summary.spend());
        this.impressions = number(summary.impressions());
        this.reach = number(summary.reach());
        this.frequency = decimal(summary.frequency());
        this.clicks = number(summary.clicks());
        this.cpc = decimal(summary.cpc());
        this.cpm = decimal(summary.cpm());
        this.ctr = decimal(summary.ctr());
        this.purchases = decimal(summary.purchases());
        this.purchaseValue = decimal(summary.purchaseValue());
        this.purchaseRoas = decimal(summary.purchaseRoas());
        this.websitePurchaseRoas = decimal(summary.websitePurchaseRoas());
        this.lastSyncedAt = now;
    }

    private static BigDecimal decimal(String value) {
        if (!hasText(value)) {
            return null;
        }
        try {
            return new BigDecimal(value);
        } catch (NumberFormatException _) {
            return null;
        }
    }

    private static Long number(String value) {
        if (!hasText(value)) {
            return null;
        }
        try {
            return Long.valueOf(value);
        } catch (NumberFormatException _) {
            return null;
        }
    }

    private static LocalDate date(String value) {
        if (!hasText(value)) {
            return null;
        }
        try {
            return LocalDate.parse(value);
        } catch (DateTimeParseException _) {
            return null;
        }
    }

    private static boolean hasText(String value) {
        return value != null && !value.isBlank();
    }
}
