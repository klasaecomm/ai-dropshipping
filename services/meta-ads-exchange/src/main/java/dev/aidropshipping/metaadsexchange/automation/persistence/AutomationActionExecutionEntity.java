package dev.aidropshipping.metaadsexchange.automation.persistence;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import jakarta.persistence.UniqueConstraint;
import lombok.AccessLevel;
import lombok.Getter;
import lombok.NoArgsConstructor;
import dev.aidropshipping.metaadsexchange.automation.domain.RuleAction;

import java.time.Instant;
import java.util.UUID;

@Entity
@Getter
@NoArgsConstructor(access = AccessLevel.PROTECTED)
@Table(
        name = "automation_action_executions",
        uniqueConstraints = @UniqueConstraint(
                name = "uk_action_execution_idempotency",
                columnNames = {"owner_user_id", "idempotency_key"}
        )
)
public class AutomationActionExecutionEntity {

    @Id
    private UUID id;

    @Column(nullable = false)
    private UUID recommendationId;

    @Column(nullable = false)
    private String ownerUserId;

    @Column(nullable = false)
    private UUID metaAccountId;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false)
    private RuleAction action;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false)
    private AutomationActionExecutionStatus status;

    @Column(nullable = false)
    private String idempotencyKey;

    @Column(length = 10000)
    private String targetId;

    public void recordKnownTarget(String targetId) {
        if (targetId != null && !targetId.isBlank()) this.targetId = targetId;
    }

    @Column(length = 4000)
    private String lastError;

    @Column(length = 10000)
    private String requestPayload;

    @Column(length = 10000)
    private String commandPayload;

    @Column
    private String executionMetaAccountId;

    @Column(columnDefinition = "text")
    private String recoveryEvidenceJson;

    public void pinExecutionAccount(String physicalAccountId) { this.executionMetaAccountId = physicalAccountId; }
    public void recordRecoveryEvidence(String evidence) { this.recoveryEvidenceJson = evidence; }

    public void recordCommand(String commandPayload) {
        this.commandPayload = commandPayload;
    }

    @Column(nullable = false)
    private Instant createdAt;

    @Column(nullable = false)
    private Instant updatedAt;

    private AutomationActionExecutionEntity(
            UUID recommendationId,
            String ownerUserId,
            UUID metaAccountId,
            RuleAction action,
            String idempotencyKey,
            String requestPayload
    ) {
        Instant now = Instant.now();
        this.id = UUID.randomUUID();
        this.recommendationId = recommendationId;
        this.ownerUserId = ownerUserId;
        this.metaAccountId = metaAccountId;
        this.action = action;
        this.status = AutomationActionExecutionStatus.EXECUTING;
        this.idempotencyKey = idempotencyKey;
        this.requestPayload = requestPayload;
        this.createdAt = now;
        this.updatedAt = now;
    }

    public static AutomationActionExecutionEntity start(
            AutomationRecommendationEntity recommendation,
            String idempotencyKey,
            String requestPayload
    ) {
        return new AutomationActionExecutionEntity(
                recommendation.getId(),
                recommendation.getOwnerUserId(),
                recommendation.getMetaAccountId(),
                recommendation.getAction(),
                idempotencyKey,
                requestPayload
        );
    }

    public void complete(String targetId) {
        this.status = AutomationActionExecutionStatus.COMPLETED;
        this.targetId = targetId;
        this.lastError = null;
        this.updatedAt = Instant.now();
    }

    public void markUncertain(String error) {
        this.status = AutomationActionExecutionStatus.UNCERTAIN;
        this.lastError = error != null && error.length() > 4000 ? error.substring(0, 4000) : error;
        this.updatedAt = Instant.now();
    }

    public void fail(String error) {
        this.status = AutomationActionExecutionStatus.FAILED;
        this.lastError = error != null && error.length() > 4000 ? error.substring(0, 4000) : error;
        this.updatedAt = Instant.now();
    }
}
