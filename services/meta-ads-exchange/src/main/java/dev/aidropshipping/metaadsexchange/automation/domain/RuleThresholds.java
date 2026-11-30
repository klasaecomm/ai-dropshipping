package dev.aidropshipping.metaadsexchange.automation.domain;

import java.math.BigDecimal;

public record RuleThresholds(
        BigDecimal maxCpa,
        BigDecimal minRoas,
        BigDecimal minContributionMargin,
        BigDecimal minCtr,
        BigDecimal maxRefundRate,
        BigDecimal maxChargebackRate,
        BigDecimal dailySpendLimit,
        BigDecimal emergencyStopLoss,
        BigDecimal scaleRoas,
        BigDecimal fatigueCtrDropRate,
        BigDecimal maxSupportTicketsPer100Orders,
        Long maxDeliveryComplaints,
        Integer maxCashConversionCycleDays,
        Long minPurchasesForScaling
) {

    private static final BigDecimal DEFAULT_MAX_CPA = BigDecimal.valueOf(80);
    private static final BigDecimal DEFAULT_MIN_ROAS = BigDecimal.valueOf(1.5);
    private static final BigDecimal DEFAULT_MIN_CONTRIBUTION_MARGIN = BigDecimal.ZERO;
    private static final BigDecimal DEFAULT_MIN_CTR = BigDecimal.valueOf(0.008);
    private static final BigDecimal DEFAULT_MAX_REFUND_RATE = BigDecimal.valueOf(0.08);
    private static final BigDecimal DEFAULT_MAX_CHARGEBACK_RATE = BigDecimal.valueOf(0.01);
    private static final BigDecimal DEFAULT_DAILY_SPEND_LIMIT = BigDecimal.valueOf(1000);
    private static final BigDecimal DEFAULT_EMERGENCY_STOP_LOSS = BigDecimal.valueOf(300);
    private static final BigDecimal DEFAULT_SCALE_ROAS = BigDecimal.valueOf(2.5);
    private static final BigDecimal DEFAULT_FATIGUE_CTR_DROP_RATE = BigDecimal.valueOf(0.3);
    private static final BigDecimal DEFAULT_MAX_SUPPORT_TICKETS_PER_100_ORDERS = BigDecimal.valueOf(15);
    private static final Long DEFAULT_MAX_DELIVERY_COMPLAINTS = 0L;
    private static final Integer DEFAULT_MAX_CASH_CONVERSION_CYCLE_DAYS = 14;
    private static final Long DEFAULT_MIN_PURCHASES_FOR_SCALING = 5L;

    public RuleThresholds {
        maxCpa = defaultValue(maxCpa, DEFAULT_MAX_CPA);
        minRoas = defaultValue(minRoas, DEFAULT_MIN_ROAS);
        minContributionMargin = defaultValue(minContributionMargin, DEFAULT_MIN_CONTRIBUTION_MARGIN);
        minCtr = defaultValue(minCtr, DEFAULT_MIN_CTR);
        maxRefundRate = defaultValue(maxRefundRate, DEFAULT_MAX_REFUND_RATE);
        maxChargebackRate = defaultValue(maxChargebackRate, DEFAULT_MAX_CHARGEBACK_RATE);
        dailySpendLimit = defaultValue(dailySpendLimit, DEFAULT_DAILY_SPEND_LIMIT);
        emergencyStopLoss = defaultValue(emergencyStopLoss, DEFAULT_EMERGENCY_STOP_LOSS);
        scaleRoas = defaultValue(scaleRoas, DEFAULT_SCALE_ROAS);
        fatigueCtrDropRate = defaultValue(fatigueCtrDropRate, DEFAULT_FATIGUE_CTR_DROP_RATE);
        maxSupportTicketsPer100Orders = defaultValue(
                maxSupportTicketsPer100Orders,
                DEFAULT_MAX_SUPPORT_TICKETS_PER_100_ORDERS
        );
        maxDeliveryComplaints = defaultValue(maxDeliveryComplaints, DEFAULT_MAX_DELIVERY_COMPLAINTS);
        maxCashConversionCycleDays = defaultValue(
                maxCashConversionCycleDays,
                DEFAULT_MAX_CASH_CONVERSION_CYCLE_DAYS
        );
        minPurchasesForScaling = defaultValue(minPurchasesForScaling, DEFAULT_MIN_PURCHASES_FOR_SCALING);
    }

    public static RuleThresholds defaults() {
        return new RuleThresholds(
                DEFAULT_MAX_CPA,
                DEFAULT_MIN_ROAS,
                DEFAULT_MIN_CONTRIBUTION_MARGIN,
                DEFAULT_MIN_CTR,
                DEFAULT_MAX_REFUND_RATE,
                DEFAULT_MAX_CHARGEBACK_RATE,
                DEFAULT_DAILY_SPEND_LIMIT,
                DEFAULT_EMERGENCY_STOP_LOSS,
                DEFAULT_SCALE_ROAS,
                DEFAULT_FATIGUE_CTR_DROP_RATE,
                DEFAULT_MAX_SUPPORT_TICKETS_PER_100_ORDERS,
                DEFAULT_MAX_DELIVERY_COMPLAINTS,
                DEFAULT_MAX_CASH_CONVERSION_CYCLE_DAYS,
                DEFAULT_MIN_PURCHASES_FOR_SCALING
        );
    }

    private static BigDecimal defaultValue(BigDecimal value, BigDecimal defaultValue) {
        return value != null ? value : defaultValue;
    }

    private static Long defaultValue(Long value, Long defaultValue) {
        return value != null ? value : defaultValue;
    }

    private static Integer defaultValue(Integer value, Integer defaultValue) {
        return value != null ? value : defaultValue;
    }
}
