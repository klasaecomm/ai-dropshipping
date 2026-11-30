package dev.aidropshipping.metaadsexchange.meta.persistence;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import jakarta.persistence.UniqueConstraint;
import lombok.AccessLevel;
import lombok.Builder;
import lombok.Getter;
import lombok.NoArgsConstructor;
import dev.aidropshipping.metaadsexchange.automation.domain.CampaignPreset;
import dev.aidropshipping.metaadsexchange.meta.domain.MetaCampaignType;

import java.time.Instant;
import java.util.UUID;

@Entity
@Getter
@NoArgsConstructor(access = AccessLevel.PROTECTED)
@Table(
        name = "meta_full_launch_requests",
        uniqueConstraints = {
                @UniqueConstraint(
                        name = "uk_meta_full_launch_owner_account_idempotency",
                        columnNames = {"owner_user_id", "meta_account_id", "idempotency_key"}
                )
        }
)
public class MetaFullLaunchRequestEntity {

    @Id
    private UUID id;

    @Column(nullable = false)
    private String ownerUserId;

    @Column(nullable = false)
    private UUID metaAccountId;

    @Column
    private String executionMetaAccountId;

    @Column(columnDefinition = "text")
    private String executionConfigurationJson;

    @com.fasterxml.jackson.annotation.JsonIgnore
    @Column(length = 64)
    private String executionCredentialFingerprint;

    @Column(nullable=false)
    private boolean cancelledBeforeDispatch;

    @Column(nullable=false)
    private boolean closedAfterReview;

    public void closeAfterReview() {
        if (status != MetaRequestStatus.FAILED) throw new IllegalStateException("Only a stopped attempt can be closed");
        closedAfterReview = true;
        nextRetryAt = null;
        updatedAt = Instant.now();
    }

    @Column(nullable = false)
    private String campaignName;

    @Column
    private String productId;

    @Column
    private String brandId;

    @Column
    private String idempotencyKey;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false)
    private MetaCampaignType campaignType;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false)
    private CampaignPreset preset;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false)
    private MetaRequestStatus status;

    @Enumerated(EnumType.STRING)
    @Column
    private MetaLaunchStep currentStep;

    @Column
    private String metaCampaignId;

    @Column(columnDefinition = "text")
    private String metaAdSetIdsJson;

    @Column(columnDefinition = "text")
    private String metaCreativeIdsJson;

    @Column(columnDefinition = "text")
    private String metaAdIdsJson;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false)
    private MetaLaunchCompensationStatus compensationStatus;

    @Column(length = 4000)
    private String compensationMessage;

    @Column(nullable = false)
    private int retryAttempts;

    @Column
    private Instant nextRetryAt;

    @Column
    private Instant lastRetryAt;

    @Column(length = 4000)
    private String retryMessage;

    @Column(nullable = false, columnDefinition = "text")
    private String payloadJson;

    /** Normalized client intent before library checksums are pinned. Null denotes a legacy row. */
    @Column(columnDefinition = "text")
    private String acceptedInputJson;

    @Column(length = 4000)
    private String errorMessage;

    @Column(nullable = false)
    private Instant createdAt;

    @Column(nullable = false)
    private Instant updatedAt;

    private MetaFullLaunchRequestEntity(MetaFullLaunchCreation creation, Instant now) {
        this.id = UUID.randomUUID();
        this.ownerUserId = creation.getOwnerUserId();
        this.metaAccountId = creation.getMetaAccountId();
        this.executionMetaAccountId = creation.getExecutionMetaAccountId();
        this.executionConfigurationJson = creation.getExecutionConfigurationJson();
        this.executionCredentialFingerprint = creation.getExecutionCredentialFingerprint();
        this.campaignName = creation.getCampaignName();
        this.productId = creation.getProductId();
        this.brandId = creation.getBrandId();
        this.idempotencyKey = creation.getIdempotencyKey();
        this.campaignType = creation.getCampaignType() != null ? creation.getCampaignType() : MetaCampaignType.TEST;
        this.preset = creation.getPreset() != null ? creation.getPreset() : CampaignPreset.TRAFFIC;
        this.payloadJson = creation.getPayloadJson();
        this.acceptedInputJson = creation.getAcceptedInputJson();
        this.status = MetaRequestStatus.PENDING;
        this.currentStep = MetaLaunchStep.ACCEPTED;
        this.compensationStatus = MetaLaunchCompensationStatus.NOT_REQUIRED;
        this.retryAttempts = 0;
        this.createdAt = now;
        this.updatedAt = now;
    }

    public static MetaFullLaunchRequestEntity create(MetaFullLaunchCreation creation) {
        return new MetaFullLaunchRequestEntity(creation, Instant.now());
    }

    public void markStep(MetaLaunchStep step) {
        this.status = MetaRequestStatus.PROCESSING;
        this.currentStep = step;
        this.updatedAt = Instant.now();
    }

    public void markCompleted(String metaCampaignId) {
        this.status = MetaRequestStatus.COMPLETED;
        this.currentStep = MetaLaunchStep.COMPLETED;
        this.metaCampaignId = metaCampaignId;
        this.compensationStatus = MetaLaunchCompensationStatus.NOT_REQUIRED;
        this.compensationMessage = null;
        this.nextRetryAt = null;
        this.retryMessage = null;
        this.errorMessage = null;
        this.updatedAt = Instant.now();
    }

    public void markCreatedCampaign(String metaCampaignId) {
        this.metaCampaignId = metaCampaignId;
        this.updatedAt = Instant.now();
    }

    public void markCreatedAdSets(String metaAdSetIdsJson) {
        this.metaAdSetIdsJson = metaAdSetIdsJson;
        this.updatedAt = Instant.now();
    }

    public void markCreatedCreatives(String metaCreativeIdsJson) {
        this.metaCreativeIdsJson = metaCreativeIdsJson;
        this.updatedAt = Instant.now();
    }

    public void markCreatedAds(String metaAdIdsJson) {
        this.metaAdIdsJson = metaAdIdsJson;
        this.updatedAt = Instant.now();
    }

    public void markFailed(MetaLaunchStep failedStep, String errorMessage) {
        this.status = MetaRequestStatus.FAILED;
        this.currentStep = failedStep != null ? failedStep : MetaLaunchStep.FAILED;
        this.errorMessage = truncate(errorMessage);
        this.updatedAt = Instant.now();
    }

    public void markCompensationPending() {
        this.compensationStatus = MetaLaunchCompensationStatus.PENDING;
        this.compensationMessage = null;
        this.updatedAt = Instant.now();
    }

    public void markCompensationCompleted(String message) {
        this.compensationStatus = MetaLaunchCompensationStatus.COMPLETED;
        this.compensationMessage = truncate(message);
        this.updatedAt = Instant.now();
    }

    public void markCompensationFailed(String message) {
        this.compensationStatus = MetaLaunchCompensationStatus.FAILED;
        this.compensationMessage = truncate(message);
        this.updatedAt = Instant.now();
    }

    public void scheduleRetry(Instant nextRetryAt, String message) {
        this.nextRetryAt = nextRetryAt;
        this.retryMessage = truncate(message);
        this.updatedAt = Instant.now();
    }

    public void cancelBeforeDispatch() {
        if (status != MetaRequestStatus.PENDING || metaCampaignId != null)
            throw new IllegalStateException("Only an unaccepted attempt can be cancelled");
        cancelledBeforeDispatch=true;
        markFailed(MetaLaunchStep.ACCEPTED,"Próba została anulowana przed przyjęciem do wykonania. Nie utworzono kampanii.");
        nextRetryAt=null;
    }

    public void markRetryEnqueued(Instant now) {
        this.status = MetaRequestStatus.PENDING;
        this.retryAttempts++;
        this.lastRetryAt = now;
        this.nextRetryAt = null;
        this.retryMessage = null;
        this.updatedAt = now;
    }

    private static String truncate(String value) {
        return value != null && value.length() > 4000 ? value.substring(0, 4000) : value;
    }

    @Getter
    @Builder
    public static class MetaFullLaunchCreation {
        private final String ownerUserId;
        private final UUID metaAccountId;
        private final String executionMetaAccountId;
        private final String executionConfigurationJson;
        private final String executionCredentialFingerprint;
        private final String campaignName;
        private final String productId;
        private final String brandId;
        private final String idempotencyKey;
        private final MetaCampaignType campaignType;
        private final CampaignPreset preset;
        private final String payloadJson;
        private final String acceptedInputJson;
    }
}
