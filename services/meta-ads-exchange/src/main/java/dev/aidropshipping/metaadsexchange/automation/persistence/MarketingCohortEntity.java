package dev.aidropshipping.metaadsexchange.automation.persistence;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import lombok.AccessLevel;
import lombok.Builder;
import lombok.Getter;
import lombok.NoArgsConstructor;

import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.Locale;
import java.util.UUID;

@Entity
@Getter
@NoArgsConstructor(access = AccessLevel.PROTECTED)
@Table(name = "marketing_cohorts")
public class MarketingCohortEntity {

    @Id
    private UUID id;

    @Column(nullable = false)
    private String ownerUserId;

    @Column(nullable = false)
    private UUID metaAccountId;

    @Column(nullable = false)
    private LocalDate cohortDate;

    private String metaCampaignId;
    private String metaAdsetId;
    private String countryCode;
    private String productId;
    private String brandId;

    @Column(nullable = false)
    private int daysSincePurchase;

    @Column(nullable = false)
    private long orders;

    @Column(nullable = false)
    private long repeatOrders;

    @Column(nullable = false)
    private long refundedOrders;

    @Column(nullable = false)
    private long chargebackOrders;

    @Column(nullable = false)
    private long supportTickets;

    @Column(nullable = false)
    private long deliveryComplaints;

    @Column(nullable = false)
    private BigDecimal revenue;

    @Column(nullable = false)
    private BigDecimal grossMargin;

    @Column(nullable = false)
    private Instant createdAt;

    @Column(nullable = false)
    private Instant updatedAt;

    @Builder
    private MarketingCohortEntity(MarketingCohortCreation creation) {
        Instant now = Instant.now();
        this.id = UUID.randomUUID();
        this.ownerUserId = creation.getOwnerUserId();
        this.metaAccountId = creation.getMetaAccountId();
        this.cohortDate = creation.getCohortDate();
        this.metaCampaignId = normalize(creation.getMetaCampaignId());
        this.metaAdsetId = normalize(creation.getMetaAdsetId());
        this.countryCode = normalizeCountryCode(creation.getCountryCode());
        this.productId = normalize(creation.getProductId());
        this.brandId = normalize(creation.getBrandId());
        this.daysSincePurchase = Math.max(creation.getDaysSincePurchase(), 0);
        this.orders = nonNegative(creation.getOrders());
        this.repeatOrders = nonNegative(creation.getRepeatOrders());
        this.refundedOrders = nonNegative(creation.getRefundedOrders());
        this.chargebackOrders = nonNegative(creation.getChargebackOrders());
        this.supportTickets = nonNegative(creation.getSupportTickets());
        this.deliveryComplaints = nonNegative(creation.getDeliveryComplaints());
        this.revenue = zero(creation.getRevenue());
        this.grossMargin = zero(creation.getGrossMargin());
        this.createdAt = now;
        this.updatedAt = now;
    }

    public static MarketingCohortEntity create(MarketingCohortCreation creation) {
        return new MarketingCohortEntity(creation);
    }

    public void update(MarketingCohortCreation creation) {
        this.cohortDate = creation.getCohortDate();
        this.metaCampaignId = normalize(creation.getMetaCampaignId());
        this.metaAdsetId = normalize(creation.getMetaAdsetId());
        this.countryCode = normalizeCountryCode(creation.getCountryCode());
        this.productId = normalize(creation.getProductId());
        this.brandId = normalize(creation.getBrandId());
        this.daysSincePurchase = Math.max(creation.getDaysSincePurchase(), 0);
        this.orders = nonNegative(creation.getOrders());
        this.repeatOrders = nonNegative(creation.getRepeatOrders());
        this.refundedOrders = nonNegative(creation.getRefundedOrders());
        this.chargebackOrders = nonNegative(creation.getChargebackOrders());
        this.supportTickets = nonNegative(creation.getSupportTickets());
        this.deliveryComplaints = nonNegative(creation.getDeliveryComplaints());
        this.revenue = zero(creation.getRevenue());
        this.grossMargin = zero(creation.getGrossMargin());
        this.updatedAt = Instant.now();
    }

    public boolean isUnhealthy() {
        if (orders <= 0) {
            return false;
        }
        BigDecimal ordersValue = BigDecimal.valueOf(orders);
        BigDecimal refundRate = BigDecimal.valueOf(refundedOrders).divide(ordersValue, 4, java.math.RoundingMode.HALF_UP);
        BigDecimal chargebackRate = BigDecimal.valueOf(chargebackOrders).divide(ordersValue, 4, java.math.RoundingMode.HALF_UP);
        BigDecimal supportRate = BigDecimal.valueOf(supportTickets).divide(ordersValue, 4, java.math.RoundingMode.HALF_UP);
        return refundRate.compareTo(BigDecimal.valueOf(0.08)) > 0
                || chargebackRate.compareTo(BigDecimal.valueOf(0.01)) > 0
                || supportRate.compareTo(BigDecimal.valueOf(0.20)) > 0
                || deliveryComplaints > 0;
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
    public static class MarketingCohortCreation {
        private final String ownerUserId;
        private final UUID metaAccountId;
        private final LocalDate cohortDate;
        private final String metaCampaignId;
        private final String metaAdsetId;
        private final String countryCode;
        private final String productId;
        private final String brandId;
        private final int daysSincePurchase;
        private final Long orders;
        private final Long repeatOrders;
        private final Long refundedOrders;
        private final Long chargebackOrders;
        private final Long supportTickets;
        private final Long deliveryComplaints;
        private final BigDecimal revenue;
        private final BigDecimal grossMargin;
    }
}
