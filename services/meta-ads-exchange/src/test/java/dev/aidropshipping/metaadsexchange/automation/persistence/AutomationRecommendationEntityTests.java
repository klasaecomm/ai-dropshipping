package dev.aidropshipping.metaadsexchange.automation.persistence;

import org.junit.jupiter.api.Test;
import dev.aidropshipping.metaadsexchange.automation.domain.RuleAction;

import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class AutomationRecommendationEntityTests {

    @Test
    void approveMovesPendingRecommendationToApproved() {
        AutomationRecommendationEntity recommendation = recommendation();

        recommendation.approve("buyer-1");

        assertThat(recommendation.getStatus()).isEqualTo(AutomationRecommendationStatus.APPROVED);
        assertThat(recommendation.getApprovedByUserId()).isEqualTo("buyer-1");
        assertThat(recommendation.getApprovedAt()).isNotNull();
    }

    @Test
    void rejectMovesPendingRecommendationToRejected() {
        AutomationRecommendationEntity recommendation = recommendation();

        recommendation.reject("buyer-1", "Not now");

        assertThat(recommendation.getStatus()).isEqualTo(AutomationRecommendationStatus.REJECTED);
        assertThat(recommendation.getRejectedByUserId()).isEqualTo("buyer-1");
        assertThat(recommendation.getRejectionReason()).isEqualTo("Not now");
    }

    @Test
    void cannotApproveRecommendationTwice() {
        AutomationRecommendationEntity recommendation = recommendation();
        recommendation.approve("buyer-1");

        assertThatThrownBy(() -> recommendation.approve("buyer-1"))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("not pending");
    }

    @Test
    void cannotRejectRecommendationAfterApprovalStarted() {
        AutomationRecommendationEntity recommendation = recommendation();
        recommendation.approve("buyer-1");

        assertThatThrownBy(() -> recommendation.reject("buyer-2", "Too late"))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("not pending");
    }

    @Test
    void actionExecutionCompletesOrFailsWithAuditData() {
        AutomationRecommendationEntity recommendation = recommendation();
        AutomationActionExecutionEntity execution = AutomationActionExecutionEntity.start(
                recommendation,
                "recommendation:" + recommendation.getId(),
                "{}"
        );

        execution.complete("adset-1");

        assertThat(execution.getStatus()).isEqualTo(AutomationActionExecutionStatus.COMPLETED);
        assertThat(execution.getTargetId()).isEqualTo("adset-1");
        assertThat(execution.getUpdatedAt()).isNotNull();
    }

    private static AutomationRecommendationEntity recommendation() {
        return AutomationRecommendationEntity.create(
                AutomationRecommendationEntity.AutomationRecommendationCreation.builder()
                        .ownerUserId("user-1")
                        .metaAccountId(UUID.randomUUID())
                        .action(RuleAction.PAUSE_AD_SET)
                        .severity(AutomationSeverity.HIGH)
                        .moduleName("Kill rules")
                        .reason("Bad CPA")
                        .metaCampaignId("campaign-1")
                        .metaAdsetId("adset-1")
                        .build()
        );
    }
}
