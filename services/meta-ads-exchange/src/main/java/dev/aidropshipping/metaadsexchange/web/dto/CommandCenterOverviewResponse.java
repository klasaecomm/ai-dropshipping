package dev.aidropshipping.metaadsexchange.web.dto;

import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;

public record CommandCenterOverviewResponse(
        LocalDate dateFrom,
        LocalDate dateTo,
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
        long pendingRecommendations,
        long failedExecutions,
        Instant lastMetaDataPulledAt,
        Instant lastCampaignsPulledAt,
        Instant lastAdSetsPulledAt,
        Instant lastAdsPulledAt,
        Instant lastInsightsPulledAt,
        String currency,
        String qualityStatus,
        long observedCampaignDays,
        long expectedCampaignDays,
        long unverifiedSnapshots,
        Instant qualityObservedAt,
        long uncertainExecutions,
        long executingActions
) {
}
