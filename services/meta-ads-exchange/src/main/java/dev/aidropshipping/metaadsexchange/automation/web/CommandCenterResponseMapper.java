package dev.aidropshipping.metaadsexchange.automation.web;

import org.springframework.stereotype.Component;
import dev.aidropshipping.metaadsexchange.automation.persistence.AutomationActionExecutionEntity;
import dev.aidropshipping.metaadsexchange.automation.persistence.AutomationPolicyEntity;
import dev.aidropshipping.metaadsexchange.automation.persistence.AutomationRecommendationEntity;
import dev.aidropshipping.metaadsexchange.automation.persistence.MarketingCohortEntity;
import dev.aidropshipping.metaadsexchange.automation.persistence.MarketingQualitySnapshotEntity;
import dev.aidropshipping.metaadsexchange.web.dto.AutomationActionExecutionResponse;
import dev.aidropshipping.metaadsexchange.web.dto.AutomationPolicyResponse;
import dev.aidropshipping.metaadsexchange.web.dto.AutomationRecommendationResponse;
import dev.aidropshipping.metaadsexchange.web.dto.MarketingCohortResponse;
import dev.aidropshipping.metaadsexchange.web.dto.MarketingQualitySnapshotResponse;

@Component
public class CommandCenterResponseMapper {

    public MarketingQualitySnapshotResponse toResponse(MarketingQualitySnapshotEntity snapshot) {
        var metrics = snapshot.toMetrics();
        return new MarketingQualitySnapshotResponse(
                snapshot.getId(),
                snapshot.getMetaAccountId(),
                snapshot.getSnapshotDate(),
                snapshot.getMetaCampaignId(),
                snapshot.getMetaAdsetId(),
                snapshot.getMetaAdId(),
                snapshot.getCountryCode(),
                snapshot.getProductId(),
                snapshot.getBrandId(),
                metrics.adSpend(),
                metrics.attributedRevenue(),
                metrics.totalRevenue(),
                metrics.cpa(),
                metrics.aov(),
                metrics.roas(),
                metrics.mer(),
                metrics.cvr(),
                metrics.grossMargin(),
                metrics.contributionMargin(),
                metrics.refundAdjustedRoas(),
                metrics.supportTicketsPer100Orders(),
                metrics.deliveryComplaints(),
                metrics.cashConversionCycleDays(),
                snapshot.qualityEvidence(),
                snapshot.getRevision(),
                snapshot.getClicks(),
                snapshot.getImpressions(),
                snapshot.getPurchases()
        );
    }

    public MarketingCohortResponse toResponse(MarketingCohortEntity cohort) {
        return new MarketingCohortResponse(
                cohort.getId(),
                cohort.getCohortDate(),
                cohort.getMetaCampaignId(),
                cohort.getMetaAdsetId(),
                cohort.getCountryCode(),
                cohort.getProductId(),
                cohort.getBrandId(),
                cohort.getDaysSincePurchase(),
                cohort.getOrders(),
                cohort.getRepeatOrders(),
                cohort.getRefundedOrders(),
                cohort.getChargebackOrders(),
                cohort.getSupportTickets(),
                cohort.getDeliveryComplaints(),
                cohort.getRevenue(),
                cohort.getGrossMargin(),
                cohort.isUnhealthy()
        );
    }

    public AutomationRecommendationResponse toResponse(AutomationRecommendationEntity recommendation) {
        return new AutomationRecommendationResponse(
                recommendation.getId(),
                recommendation.getMetaAccountId(),
                recommendation.getQualitySnapshotId(),
                recommendation.getAction(),
                recommendation.getStatus().name(),
                recommendation.getSeverity().name(),
                recommendation.getModuleName(),
                recommendation.getReason(),
                recommendation.getMultiplier(),
                recommendation.getMetaCampaignId(),
                recommendation.getMetaAdsetId(),
                recommendation.getMetaAdId(),
                recommendation.getCountryCode(),
                recommendation.expansionCountryCodes(),
                recommendation.getProductId(),
                recommendation.getBrandId(),
                recommendation.getExpiresAt(),
                recommendation.getLastError(),
                recommendation.getCreatedAt(),
                recommendation.getUpdatedAt(),
                recommendation.getQualitySnapshotRevision(),
                recommendation.getSource() != null ? recommendation.getSource().name() : null
        );
    }

    public AutomationPolicyResponse toResponse(AutomationPolicyEntity policy) {
        var thresholds = policy.toThresholds();
        return new AutomationPolicyResponse(
                policy.getId(),
                policy.getName(),
                policy.getDescription(),
                policy.getPolicyType(),
                policy.getPolicyScope(),
                policy.getScopeValue(),
                policy.isEnabled(),
                thresholds.maxCpa(),
                thresholds.minRoas(),
                thresholds.minContributionMargin(),
                thresholds.minCtr(),
                thresholds.maxRefundRate(),
                thresholds.maxChargebackRate(),
                thresholds.dailySpendLimit(),
                thresholds.emergencyStopLoss(),
                thresholds.scaleRoas(),
                thresholds.fatigueCtrDropRate(),
                thresholds.maxSupportTicketsPer100Orders(),
                thresholds.maxDeliveryComplaints(),
                thresholds.maxCashConversionCycleDays(),
                thresholds.minPurchasesForScaling(),
                policy.getCreatedAt(),
                policy.getUpdatedAt()
        );
    }

    public AutomationActionExecutionResponse toResponse(AutomationActionExecutionEntity execution) {
        return new AutomationActionExecutionResponse(
                execution.getId(),
                execution.getRecommendationId(),
                execution.getMetaAccountId(),
                execution.getAction(),
                execution.getStatus().name(),
                execution.getIdempotencyKey(),
                execution.getTargetId(),
                execution.getLastError(),
                execution.getCreatedAt(),
                execution.getUpdatedAt()
        );
    }
}
