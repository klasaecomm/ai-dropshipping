package dev.aidropshipping.metaadsexchange.automation.persistence;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Version;
import dev.aidropshipping.metaadsexchange.automation.domain.QualityEvidence;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.datatype.jsr310.JavaTimeModule;
import com.fasterxml.jackson.core.JsonProcessingException;
import jakarta.persistence.Table;
import jakarta.persistence.UniqueConstraint;
import lombok.AccessLevel;
import lombok.Builder;
import lombok.Getter;
import lombok.NoArgsConstructor;
import dev.aidropshipping.metaadsexchange.automation.domain.MarketingMetrics;

import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.Locale;
import java.util.UUID;

@Entity
@Getter
@NoArgsConstructor(access = AccessLevel.PROTECTED)
@Table(
        name = "marketing_quality_snapshots",
        uniqueConstraints = @UniqueConstraint(
                name = "uk_quality_snapshot_scope",
                columnNames = {
                        "owner_user_id", "meta_account_id", "snapshot_date", "meta_campaign_id", "meta_adset_id",
                        "meta_ad_id", "country_code", "product_id", "brand_id"
                }
        )
)
public class MarketingQualitySnapshotEntity {

    private static final ObjectMapper EVIDENCE_MAPPER = new ObjectMapper().registerModule(new JavaTimeModule());

    @Id
    private UUID id;

    @Version
    @Column(nullable = false)
    private long revision;

    @Column(length = 16384)
    private String qualityEvidenceJson;

    public QualityEvidence qualityEvidence() {
        if (qualityEvidenceJson == null) return null;
        try { return EVIDENCE_MAPPER.readValue(qualityEvidenceJson, QualityEvidence.class); }
        catch (JsonProcessingException e) { throw new IllegalStateException("Invalid stored quality evidence", e); }
    }


    @Column(nullable = false)
    private String ownerUserId;

    @Column(nullable = false)
    private UUID metaAccountId;

    @Column(nullable = false)
    private LocalDate snapshotDate;

    private String metaCampaignId;
    private String metaAdsetId;
    private String metaAdId;
    private String countryCode;
    private String productId;
    private String brandId;

    @Column(nullable = false)
    private BigDecimal spend;

    @Column(nullable = false)
    private BigDecimal attributedRevenue;

    @Column(nullable = false)
    private BigDecimal totalRevenue;

    @Column(nullable = false)
    private BigDecimal grossMarginRate;

    @Column(nullable = false)
    private BigDecimal refundRate;

    @Column(nullable = false)
    private BigDecimal chargebackRate;

    @Column(nullable = false)
    private long purchases;

    @Column(nullable = false)
    private long clicks;

    @Column(nullable = false)
    private long impressions;

    @Column(nullable = false)
    private long supportTickets;

    @Column(nullable = false)
    private long deliveryComplaints;

    @Column(nullable = false)
    private int cashConversionCycleDays;

    @Column(nullable = false)
    private Instant createdAt;

    @Column(nullable = false)
    private Instant updatedAt;

    @Builder
    private MarketingQualitySnapshotEntity(MarketingQualitySnapshotCreation creation) {
        Instant now = Instant.now();
        this.id = UUID.randomUUID();
        this.ownerUserId = creation.getOwnerUserId();
        this.metaAccountId = creation.getMetaAccountId();
        update(creation, now);
        this.createdAt = now;
    }

    public static MarketingQualitySnapshotEntity create(MarketingQualitySnapshotCreation creation) {
        return new MarketingQualitySnapshotEntity(creation);
    }

    public void update(MarketingQualitySnapshotCreation creation) {
        update(creation, Instant.now());
    }

    private void update(MarketingQualitySnapshotCreation creation, Instant now) {
        try {
            this.qualityEvidenceJson = creation.getQualityEvidence() == null ? null
                    : EVIDENCE_MAPPER.writeValueAsString(creation.getQualityEvidence());
        } catch (JsonProcessingException e) { throw new IllegalArgumentException("Invalid quality evidence", e); }
        this.snapshotDate = creation.getSnapshotDate();
        this.metaCampaignId = normalize(creation.getMetaCampaignId());
        this.metaAdsetId = normalize(creation.getMetaAdsetId());
        this.metaAdId = normalize(creation.getMetaAdId());
        this.countryCode = normalizeCountryCode(creation.getCountryCode());
        this.productId = normalize(creation.getProductId());
        this.brandId = normalize(creation.getBrandId());
        this.spend = zero(creation.getSpend());
        this.attributedRevenue = zero(creation.getAttributedRevenue());
        this.totalRevenue = zero(creation.getTotalRevenue());
        this.grossMarginRate = zero(creation.getGrossMarginRate());
        this.refundRate = zero(creation.getRefundRate());
        this.chargebackRate = zero(creation.getChargebackRate());
        this.purchases = nonNegative(creation.getPurchases());
        this.clicks = nonNegative(creation.getClicks());
        this.impressions = nonNegative(creation.getImpressions());
        this.supportTickets = nonNegative(creation.getSupportTickets());
        this.deliveryComplaints = nonNegative(creation.getDeliveryComplaints());
        this.cashConversionCycleDays = Math.max(creation.getCashConversionCycleDays(), 0);
        this.updatedAt = now;
    }

    public MarketingMetrics toMetrics() {
        QualityEvidence evidence = qualityEvidence();
        if (evidence == null) return MarketingMetrics.unknown();
        boolean ads = evidence.adsComplete(), payments = evidence.paymentsComplete();
        return new MarketingMetrics(
                ads ? spend : null,
                payments ? attributedRevenue : null,
                payments ? totalRevenue : null,
                null,
                payments ? orderRate(evidence.refundedOrders()) : null,
                payments ? orderRate(evidence.disputedOrders()) : null,
                payments ? purchases : null,
                ads ? clicks : null,
                ads ? impressions : null,
                evidence.supportTickets(),
                evidence.deliveryComplaints(),
                evidence.cashConversionCycleDays(),
                evidence
        );
    }
    private BigDecimal orderRate(Long orders) {
        return orders == null ? null : purchases > 0
                ? BigDecimal.valueOf(orders).divide(BigDecimal.valueOf(purchases), 4, java.math.RoundingMode.HALF_UP)
                : BigDecimal.ZERO;
    }

    private static BigDecimal zero(BigDecimal value) {
        return value != null ? value : BigDecimal.ZERO;
    }

    private static long nonNegative(Long value) {
        return value != null && value > 0 ? value : 0;
    }

    private static String normalize(String value) {
        return value != null && !value.isBlank() ? value : null;
    }

    private static String normalizeCountryCode(String value) {
        String normalized = normalize(value);
        return normalized != null ? normalized.trim().toUpperCase(Locale.ROOT) : null;
    }

    @Getter
    @Builder
    public static class MarketingQualitySnapshotCreation {
        private final QualityEvidence qualityEvidence;
        private final String ownerUserId;
        private final UUID metaAccountId;
        private final LocalDate snapshotDate;
        private final String metaCampaignId;
        private final String metaAdsetId;
        private final String metaAdId;
        private final String countryCode;
        private final String productId;
        private final String brandId;
        private final BigDecimal spend;
        private final BigDecimal attributedRevenue;
        private final BigDecimal totalRevenue;
        private final BigDecimal grossMarginRate;
        private final BigDecimal refundRate;
        private final BigDecimal chargebackRate;
        private final Long purchases;
        private final Long clicks;
        private final Long impressions;
        private final Long supportTickets;
        private final Long deliveryComplaints;
        private final int cashConversionCycleDays;
    }
}
