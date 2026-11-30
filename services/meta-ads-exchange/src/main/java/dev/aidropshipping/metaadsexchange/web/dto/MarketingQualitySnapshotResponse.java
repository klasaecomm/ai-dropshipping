package dev.aidropshipping.metaadsexchange.web.dto;

import java.math.BigDecimal;
import dev.aidropshipping.metaadsexchange.automation.domain.QualityEvidence;
import java.time.LocalDate;
import java.util.UUID;

public record MarketingQualitySnapshotResponse(
        UUID id,
        UUID metaAccountId,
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
        BigDecimal cpa,
        BigDecimal aov,
        BigDecimal roas,
        BigDecimal mer,
        BigDecimal cvr,
        BigDecimal grossMargin,
        BigDecimal contributionMargin,
        BigDecimal refundAdjustedRoas,
        BigDecimal supportTicketsPer100Orders,
        Long deliveryComplaints,
        Integer cashConversionCycleDays,
        QualityEvidence qualityEvidence,
        long revision,
        /** Surowe liczby z Meta — panel pokazuje je w tabeli reklam obok wydatku. */
        Long clicks,
        Long impressions,
        Long purchases
) {
}
