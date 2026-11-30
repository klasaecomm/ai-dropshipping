package dev.aidropshipping.metaadsexchange.automation.domain;

import java.math.BigDecimal;

public record RuleRecommendation(
        RuleAction action,
        String module,
        String reason,
        BigDecimal suggestedBudgetMultiplier
) {

    public static RuleRecommendation keep(String reason) {
        return new RuleRecommendation(RuleAction.KEEP, "Rule engine", reason, BigDecimal.ONE);
    }
}
