package dev.aidropshipping.metaadsexchange.web.dto;

import dev.aidropshipping.metaadsexchange.automation.persistence.AutomationPolicyType;
import dev.aidropshipping.metaadsexchange.automation.persistence.AutomationPolicyScope;

import java.math.BigDecimal;

public record AutomationPolicyRequest(
        String name,
        String description,
        AutomationPolicyType policyType,
        AutomationPolicyScope policyScope,
        String scopeValue,
        Boolean enabled,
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
}
