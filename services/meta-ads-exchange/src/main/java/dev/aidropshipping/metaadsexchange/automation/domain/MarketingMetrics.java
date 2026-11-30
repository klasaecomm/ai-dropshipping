package dev.aidropshipping.metaadsexchange.automation.domain;

import java.math.BigDecimal;
import java.math.RoundingMode;

public record MarketingMetrics(
        BigDecimal adSpend,
        BigDecimal attributedRevenue,
        BigDecimal totalRevenue,
        BigDecimal grossMarginRate,
        BigDecimal refundRate,
        BigDecimal chargebackRate,
        Long purchases,
        Long clicks,
        Long impressions,
        Long supportTickets,
        Long deliveryComplaints,
        Integer cashConversionCycleDays,
        QualityEvidence qualityEvidence
) {
    /** Compatibility for hypothetical rule inputs; rates alone cannot establish financial amounts. */
    public MarketingMetrics(BigDecimal adSpend, BigDecimal attributedRevenue, BigDecimal totalRevenue,
            BigDecimal grossMarginRate, BigDecimal refundRate, BigDecimal chargebackRate, long purchases,
            long clicks, long impressions, long supportTickets, long deliveryComplaints, int cashConversionCycleDays) {
        this(adSpend, attributedRevenue, totalRevenue, grossMarginRate, refundRate, chargebackRate,
                purchases, clicks, impressions, supportTickets, deliveryComplaints, cashConversionCycleDays, null);
    }

    public static MarketingMetrics unknown() {
        return new MarketingMetrics(null,null,null,null,null,null,null,null,null,null,null,null,null);
    }
    public BigDecimal cpa() { return divide(adSpend, purchases, 2); }
    public BigDecimal aov() { return divide(totalRevenue, purchases, 2); }
    public BigDecimal roas() { return divide(attributedRevenue, adSpend, 2); }
    public BigDecimal mer() { return divide(totalRevenue, adSpend, 2); }
    public BigDecimal cvr() { return divide(decimal(purchases), clicks, 4); }
    public BigDecimal ctr() { return divide(decimal(clicks), impressions, 4); }

    public BigDecimal grossMargin() {
        return qualityEvidence != null && qualityEvidence.settledRevenueKnown()
                && totalRevenue != null && qualityEvidence.supplierCost() != null
                ? totalRevenue.subtract(qualityEvidence.supplierCost()) : null;
    }
    public BigDecimal contributionMargin() {
        return qualityEvidence != null && qualityEvidence.settledRevenueKnown()
                && qualityEvidence.settlementNet() != null && qualityEvidence.supplierCost() != null && adSpend != null
                ? qualityEvidence.settlementNet().subtract(qualityEvidence.supplierCost()).subtract(adSpend) : null;
    }
    public BigDecimal refundAdjustedRoas() {
        return qualityEvidence != null && qualityEvidence.settledRevenueKnown() && attributedRevenue != null
                ? divide(attributedRevenue.subtract(qualityEvidence.refundedAmount()), adSpend, 2) : null;
    }
    public BigDecimal supportTicketsPer100Orders() {
        return divide(supportTickets == null ? null : BigDecimal.valueOf(supportTickets).multiply(BigDecimal.valueOf(100)), purchases, 2);
    }
    private static BigDecimal decimal(Long value) { return value == null ? null : BigDecimal.valueOf(value); }
    private static BigDecimal divide(BigDecimal value, Long divisor, int scale) {
        return divide(value, decimal(divisor), scale);
    }
    private static BigDecimal divide(BigDecimal value, BigDecimal divisor, int scale) {
        return value != null && divisor != null && divisor.signum() > 0
                ? value.divide(divisor, scale, RoundingMode.HALF_UP) : null;
    }
}
