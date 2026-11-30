package dev.aidropshipping.metaadsexchange.automation.persistence;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import lombok.AccessLevel;
import lombok.Builder;
import lombok.Getter;
import lombok.NoArgsConstructor;
import dev.aidropshipping.metaadsexchange.automation.domain.RuleAction;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.UUID;

@Entity
@Getter
@NoArgsConstructor(access = AccessLevel.PROTECTED)
@Table(name = "automation_recommendations")
public class AutomationRecommendationEntity {

    @Id
    private UUID id;

    @Column(nullable = false)
    private String ownerUserId;

    @Column(nullable = false)
    private UUID metaAccountId;

    private UUID qualitySnapshotId;
    private Long qualitySnapshotRevision;
    @Column(length = 16384)
    private String evaluationThresholdsJson;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false)
    private RuleAction action;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false)
    private AutomationRecommendationStatus status;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false)
    private AutomationSeverity severity;

    @Column(nullable = false)
    private String moduleName;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false)
    private AutomationRecommendationSource source;

    @Column(nullable = false, length = 1000)
    private String reason;

    private BigDecimal multiplier;
    private String metaCampaignId;
    private String metaAdsetId;
    private String metaAdId;
    private String countryCode;

    @Column(length = 1000)
    private String expansionCountryCodes;

    private String productId;
    private String brandId;
    private Instant expiresAt;
    private Instant approvedAt;
    private String approvedByUserId;
    private Instant rejectedAt;
    private String rejectedByUserId;

    @Column(length = 1000)
    private String rejectionReason;

    @Column(length = 4000)
    private String lastError;

    @Column(nullable = false)
    private Instant createdAt;

    @Column(nullable = false)
    private Instant updatedAt;

    @Builder
    private AutomationRecommendationEntity(AutomationRecommendationCreation creation) {
        Instant now = Instant.now();
        this.id = UUID.randomUUID();
        this.ownerUserId = creation.getOwnerUserId();
        this.metaAccountId = creation.getMetaAccountId();
        this.qualitySnapshotId = creation.getQualitySnapshotId();
        this.qualitySnapshotRevision = creation.getQualitySnapshotRevision();
        this.evaluationThresholdsJson = creation.getEvaluationThresholdsJson();
        this.action = creation.getAction();
        this.status = AutomationRecommendationStatus.PENDING_APPROVAL;
        this.severity = creation.getSeverity();
        this.moduleName = creation.getModuleName();
        this.source = creation.getSource() != null ? creation.getSource() : AutomationRecommendationSource.RULE_ENGINE;
        this.reason = creation.getReason();
        this.multiplier = creation.getMultiplier();
        this.metaCampaignId = normalize(creation.getMetaCampaignId());
        this.metaAdsetId = normalize(creation.getMetaAdsetId());
        this.metaAdId = normalize(creation.getMetaAdId());
        this.countryCode = normalize(creation.getCountryCode());
        this.expansionCountryCodes = normalize(creation.getExpansionCountryCodes());
        this.productId = normalize(creation.getProductId());
        this.brandId = normalize(creation.getBrandId());
        this.expiresAt = creation.getExpiresAt();
        this.createdAt = now;
        this.updatedAt = now;
    }

    public static AutomationRecommendationEntity create(AutomationRecommendationCreation creation) {
        return new AutomationRecommendationEntity(creation);
    }

    public void approve(String userId) {
        ensurePending();
        this.status = AutomationRecommendationStatus.APPROVED;
        this.approvedAt = Instant.now();
        this.approvedByUserId = userId;
        this.updatedAt = this.approvedAt;
    }

    public void markExecuting() {
        this.status = AutomationRecommendationStatus.EXECUTING;
        this.updatedAt = Instant.now();
    }

    public void markCompleted() {
        this.status = AutomationRecommendationStatus.COMPLETED;
        this.lastError = null;
        this.updatedAt = Instant.now();
    }

    public void markUncertain(String error) {
        this.status = AutomationRecommendationStatus.UNCERTAIN;
        this.lastError = error != null && error.length() > 4000 ? error.substring(0, 4000) : error;
        this.updatedAt = Instant.now();
    }

    public void markFailed(String error) {
        this.status = AutomationRecommendationStatus.FAILED;
        this.lastError = truncate(error);
        this.updatedAt = Instant.now();
    }

    public void reject(String userId, String reason) {
        ensurePending();
        this.status = AutomationRecommendationStatus.REJECTED;
        this.rejectedAt = Instant.now();
        this.rejectedByUserId = userId;
        this.rejectionReason = truncate(reason);
        this.updatedAt = this.rejectedAt;
    }

    public boolean isExternal() {
        return source == AutomationRecommendationSource.EXTERNAL;
    }

    public boolean isExpired() {
        return expiresAt != null && expiresAt.isBefore(Instant.now());
    }

    public void expire() {
        ensurePending();
        this.status = AutomationRecommendationStatus.EXPIRED;
        this.updatedAt = Instant.now();
    }

    public java.util.List<String> expansionCountryCodes() {
        if (expansionCountryCodes == null || expansionCountryCodes.isBlank()) {
            return java.util.List.of();
        }
        return java.util.Arrays.stream(expansionCountryCodes.split(","))
                .map(String::trim)
                .filter(value -> !value.isBlank())
                .toList();
    }

    private void ensurePending() {
        if (status != AutomationRecommendationStatus.PENDING_APPROVAL) {
            throw new IllegalStateException("Recommendation is not pending approval");
        }
    }

    private static String normalize(String value) {
        return value != null && !value.isBlank() ? value : null;
    }

    private static String truncate(String value) {
        if (value == null || value.length() <= 4000) {
            return value;
        }
        return value.substring(0, 4000);
    }

    @Getter
    @Builder
    public static class AutomationRecommendationCreation {
        private final String ownerUserId;
        private final UUID metaAccountId;
        private final UUID qualitySnapshotId;
        private final Long qualitySnapshotRevision;
        private final String evaluationThresholdsJson;
        private final RuleAction action;
        private final AutomationSeverity severity;
        private final String moduleName;
        private final AutomationRecommendationSource source;
        private final String reason;
        private final BigDecimal multiplier;
        private final String metaCampaignId;
        private final String metaAdsetId;
        private final String metaAdId;
        private final String countryCode;
        private final String expansionCountryCodes;
        private final String productId;
        private final String brandId;
        private final Instant expiresAt;
    }
}
