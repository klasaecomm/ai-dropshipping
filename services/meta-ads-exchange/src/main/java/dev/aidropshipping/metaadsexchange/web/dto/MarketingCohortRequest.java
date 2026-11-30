package dev.aidropshipping.metaadsexchange.web.dto;

import java.math.BigDecimal;
import java.time.LocalDate;

public record MarketingCohortRequest(
        LocalDate cohortDate,
        String metaCampaignId,
        String metaAdsetId,
        String countryCode,
        String productId,
        String brandId,
        Integer daysSincePurchase,
        Long orders,
        Long repeatOrders,
        Long refundedOrders,
        Long chargebackOrders,
        Long supportTickets,
        Long deliveryComplaints,
        BigDecimal revenue,
        BigDecimal grossMargin
) {
}
