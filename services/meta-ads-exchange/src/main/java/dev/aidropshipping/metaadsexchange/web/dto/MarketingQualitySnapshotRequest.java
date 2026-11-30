package dev.aidropshipping.metaadsexchange.web.dto;

import java.math.BigDecimal;
import dev.aidropshipping.metaadsexchange.automation.domain.QualityEvidence;
import java.time.LocalDate;

public record MarketingQualitySnapshotRequest(
        LocalDate snapshotDate,
        String metaCampaignId,
        String metaAdsetId,
        String metaAdId,
        String countryCode,
        String productId,
        String brandId,
        BigDecimal spend,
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
    public MarketingQualitySnapshotRequest(LocalDate snapshotDate, String metaCampaignId, String metaAdsetId,
            String metaAdId, String countryCode, String productId, String brandId, BigDecimal spend,
            BigDecimal attributedRevenue, BigDecimal totalRevenue, BigDecimal grossMarginRate,
            BigDecimal refundRate, BigDecimal chargebackRate, Long purchases, Long clicks, Long impressions,
            Long supportTickets, Long deliveryComplaints, Integer cashConversionCycleDays) {
        this(snapshotDate, metaCampaignId, metaAdsetId, metaAdId, countryCode, productId, brandId, spend,
                attributedRevenue, totalRevenue, grossMarginRate, refundRate, chargebackRate, purchases,
                clicks, impressions, supportTickets, deliveryComplaints, cashConversionCycleDays, null);
    }
}
