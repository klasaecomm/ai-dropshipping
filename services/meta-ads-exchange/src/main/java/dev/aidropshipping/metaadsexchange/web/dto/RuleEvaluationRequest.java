package dev.aidropshipping.metaadsexchange.web.dto;

import dev.aidropshipping.metaadsexchange.automation.domain.PerformanceSnapshot;
import dev.aidropshipping.metaadsexchange.automation.domain.RuleThresholds;

public record RuleEvaluationRequest(
        PerformanceSnapshot snapshot,
        RuleThresholds thresholds
) {
}
