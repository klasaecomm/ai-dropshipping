package dev.aidropshipping.metaadsexchange.automation.application;

import org.springframework.stereotype.Service;
import dev.aidropshipping.metaadsexchange.automation.domain.MarketingMetrics;
import dev.aidropshipping.metaadsexchange.automation.domain.PerformanceSnapshot;
import dev.aidropshipping.metaadsexchange.automation.domain.RuleAction;
import dev.aidropshipping.metaadsexchange.automation.domain.RuleRecommendation;
import dev.aidropshipping.metaadsexchange.automation.domain.RuleThresholds;

import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.List;

@Service
public class PerformanceRuleEngine {

    public List<RuleRecommendation> evaluate(PerformanceSnapshot snapshot, RuleThresholds thresholds) {
        return evaluate(snapshot,thresholds,true);
    }
    public List<RuleRecommendation> evaluate(PerformanceSnapshot snapshot, RuleThresholds thresholds, boolean currentDay) {
        if (snapshot == null) {
            throw new IllegalArgumentException("snapshot is required");
        }
        if (snapshot.current() == null) {
            throw new IllegalArgumentException("snapshot.current is required");
        }
        RuleThresholds effectiveThresholds = thresholds != null ? thresholds : RuleThresholds.defaults();
        MarketingMetrics metrics = snapshot.current();
        List<RuleRecommendation> recommendations = new ArrayList<>();

        boolean dailySpendLimitReached = currentDay && atLeast(metrics.adSpend(), effectiveThresholds.dailySpendLimit());
        if (dailySpendLimitReached) {
            recommendations.add(new RuleRecommendation(
                    RuleAction.STOP_LOSS,
                    "Spend guard",
                    "Daily spend limit reached",
                    BigDecimal.ZERO
            ));
        }

        boolean emergencyStopLossReached = atLeast(metrics.adSpend(), effectiveThresholds.emergencyStopLoss())
                && metrics.purchases() != null && metrics.purchases() == 0;
        if (emergencyStopLossReached) {
            recommendations.add(new RuleRecommendation(
                    RuleAction.PAUSE_AD_SET,
                    "Kill rules",
                    "Emergency stop-loss reached without purchases",
                    BigDecimal.ZERO
            ));
        }

        boolean killRuleTriggered = emergencyStopLossReached
                || below(metrics.contributionMargin(), effectiveThresholds.minContributionMargin())
                || acquisitionEfficiencyBelowThreshold(metrics, effectiveThresholds);
        if (!emergencyStopLossReached && killRuleTriggered) {
            recommendations.add(new RuleRecommendation(
                    RuleAction.PAUSE_AD_SET,
                    "Kill rules",
                    "Contribution margin or blended acquisition efficiency is below threshold",
                    BigDecimal.ZERO
            ));
        }

        if (!dailySpendLimitReached
                && !killRuleTriggered
                && positive(metrics.cpa())
                && metrics.cpa().compareTo(effectiveThresholds.maxCpa()) > 0) {
            recommendations.add(new RuleRecommendation(
                    RuleAction.CUT_BUDGET,
                    "Budget rules",
                    "CPA is above threshold",
                    BigDecimal.valueOf(0.75)
            ));
        }

        if (!dailySpendLimitReached
                && !killRuleTriggered
                && atLeast(metrics.roas(), effectiveThresholds.scaleRoas())
                && atLeast(metrics.refundAdjustedRoas(), effectiveThresholds.scaleRoas())
                && positive(metrics.contributionMargin())
                && metrics.purchases() != null && metrics.purchases() >= effectiveThresholds.minPurchasesForScaling()
                && metrics.clicks() != null && metrics.clicks() > 0
                && metrics.impressions() != null && metrics.impressions() > 0
                && atLeast(metrics.ctr(), effectiveThresholds.minCtr())
                && atMost(metrics.refundRate(), effectiveThresholds.maxRefundRate())
                && atMost(metrics.chargebackRate(), effectiveThresholds.maxChargebackRate())
                && atMost(metrics.supportTicketsPer100Orders(), effectiveThresholds.maxSupportTicketsPer100Orders())
                && metrics.deliveryComplaints() != null && metrics.deliveryComplaints() <= effectiveThresholds.maxDeliveryComplaints()
                && metrics.cashConversionCycleDays() != null && metrics.cashConversionCycleDays() <= effectiveThresholds.maxCashConversionCycleDays()) {
            recommendations.add(new RuleRecommendation(
                    RuleAction.SCALE_WINNER,
                    "Scaling rules",
                    "ROAS, refund-adjusted ROAS, contribution margin and order quality are healthy",
                    BigDecimal.valueOf(1.2)
            ));
        }

        if (snapshot.previous() != null
                && fatigueDropDetected(snapshot.previous(), metrics, effectiveThresholds.fatigueCtrDropRate())) {
            recommendations.add(new RuleRecommendation(
                    RuleAction.ROTATE_CREATIVE,
                    "Creative fatigue detector",
                    "CTR or ROAS dropped versus previous period",
                    BigDecimal.ONE
            ));
        }

        if (recommendations.isEmpty()) {
            recommendations.add(RuleRecommendation.keep("No rule thresholds were breached"));
        }

        return recommendations;
    }

    private static boolean fatigueDropDetected(MarketingMetrics previous, MarketingMetrics current, BigDecimal threshold) {
        var ctrDrop = dropRate(previous.ctr(), current.ctr());
        var roasDrop = dropRate(previous.roas(), current.roas());
        return (positive(ctrDrop) && atLeast(ctrDrop,threshold)) || (positive(roasDrop) && atLeast(roasDrop,threshold));
    }

    private static boolean acquisitionEfficiencyBelowThreshold(MarketingMetrics metrics, RuleThresholds thresholds) {
        return positive(metrics.adSpend())
                && below(metrics.roas(), thresholds.minRoas())
                && below(metrics.mer(), thresholds.minRoas());
    }

    private static boolean positive(BigDecimal value) { return value != null && value.signum() > 0; }
    private static boolean atLeast(BigDecimal value, BigDecimal threshold) { return value != null && value.compareTo(threshold) >= 0; }
    private static boolean atMost(BigDecimal value, BigDecimal threshold) { return value != null && value.compareTo(threshold) <= 0; }
    private static boolean below(BigDecimal value, BigDecimal threshold) { return value != null && value.compareTo(threshold) < 0; }

    private static BigDecimal dropRate(BigDecimal previous, BigDecimal current) {
        return previous != null && current != null && previous.signum() > 0
                ? previous.subtract(current).divide(previous, 4, java.math.RoundingMode.HALF_UP)
                : null;
    }
}
