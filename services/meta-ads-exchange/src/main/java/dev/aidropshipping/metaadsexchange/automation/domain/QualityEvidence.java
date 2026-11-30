package dev.aidropshipping.metaadsexchange.automation.domain;

import java.math.BigDecimal;
import java.time.Instant;
import java.time.ZoneId;

/** Amounts use the account currency's major unit. Null means not established, never zero. */
public record QualityEvidence(
        int version,
        String source,
        String currency,
        String timezone,
        Instant observedAt,
        boolean adsComplete,
        boolean paymentsComplete,
        BigDecimal refundedAmount,
        BigDecimal pendingRefundAmount,
        BigDecimal disputedAmount,
        BigDecimal settlementNet,
        BigDecimal supplierCost,
        Long refundedOrders,
        Long disputedOrders,
        Long supportTickets,
        Long deliveryComplaints,
        Integer cashConversionCycleDays
) {
    public static final int CURRENT_VERSION = 2;
    public static final String SOURCE = "STRIPE_UTM_LEDGER";

    public QualityEvidence {
        if (version != CURRENT_VERSION || !SOURCE.equals(source))
            throw new IllegalArgumentException("Unsupported quality evidence source or version");
        if (currency == null || !currency.matches("[A-Z]{3}"))
            throw new IllegalArgumentException("Quality evidence requires an explicit currency");
        if (timezone == null || observedAt == null)
            throw new IllegalArgumentException("Quality evidence requires timezone and observedAt");
        ZoneId.of(timezone);
        nonNegative(refundedAmount, "refundedAmount");
        nonNegative(pendingRefundAmount, "pendingRefundAmount");
        nonNegative(disputedAmount, "disputedAmount");
        nonNegative(supplierCost, "supplierCost");
        nonNegative(refundedOrders, "refundedOrders");
        nonNegative(disputedOrders, "disputedOrders");
        nonNegative(supportTickets, "supportTickets");
        nonNegative(deliveryComplaints, "deliveryComplaints");
        nonNegative(cashConversionCycleDays == null ? null : cashConversionCycleDays.longValue(), "cashConversionCycleDays");
        if (paymentsComplete && (refundedAmount == null || pendingRefundAmount == null || disputedAmount == null
                || refundedOrders == null || disputedOrders == null))
            throw new IllegalArgumentException("Complete payment evidence requires adjustment amounts and counts");
    }

    public boolean freshAt(Instant now) {
        return !observedAt.isAfter(now.plusSeconds(30)) && !observedAt.isBefore(now.minusSeconds(900));
    }
    public boolean settledRevenueKnown() {
        return paymentsComplete && pendingRefundAmount.signum() == 0 && disputedAmount.signum() == 0;
    }
    private static void nonNegative(BigDecimal value, String field) {
        if (value != null && value.signum() < 0) throw new IllegalArgumentException(field + " must not be negative");
    }
    private static void nonNegative(Long value, String field) {
        if (value != null && value < 0) throw new IllegalArgumentException(field + " must not be negative");
    }
}
