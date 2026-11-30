package dev.aidropshipping.metaadsexchange.web.dto;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.UUID;

public record MarketingCohortResponse(
        UUID id,
        LocalDate cohortDate,
        String metaCampaignId,
        String metaAdsetId,
        String countryCode,
        String productId,
        String brandId,
        int daysSincePurchase,
        long orders,
        long repeatOrders,
        long refundedOrders,
        long chargebackOrders,
        long supportTickets,
        long deliveryComplaints,
        BigDecimal revenue,
        BigDecimal grossMargin,
        boolean unhealthy
) {
}
