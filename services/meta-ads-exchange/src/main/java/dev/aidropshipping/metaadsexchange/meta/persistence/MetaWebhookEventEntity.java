package dev.aidropshipping.metaadsexchange.meta.persistence;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import lombok.AccessLevel;
import lombok.Getter;
import lombok.NoArgsConstructor;

import java.time.Instant;
import java.util.UUID;

@Entity
@Getter
@NoArgsConstructor(access = AccessLevel.PROTECTED)
@Table(name = "meta_webhook_events")
public class MetaWebhookEventEntity {

    @Id
    private UUID id;

    @Column(nullable = false)
    private String objectType;

    @Column(nullable = false, length = 20000)
    private String eventPayload;

    @Column(length = 64)
    private String payloadSha256;

    private String signatureSha256;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false)
    private MetaOperationStatus verificationStatus;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false)
    private MetaOperationStatus processingStatus;

    @Column(nullable = false)
    private int processingAttempts;

    private Instant nextProcessingAt;

    private Instant lastProcessedAt;

    @Column(length = 4000)
    private String processingError;

    @Column(nullable = false)
    private Instant receivedAt;

    private MetaWebhookEventEntity(String objectType, String eventPayload, String payloadSha256, String signatureSha256, MetaOperationStatus verificationStatus) {
        this.id = UUID.randomUUID();
        this.objectType = hasText(objectType) ? objectType : "unknown";
        this.eventPayload = truncate(hasText(eventPayload) ? eventPayload : "{}", 20000);
        this.payloadSha256 = truncate(payloadSha256, 64);
        this.signatureSha256 = truncate(signatureSha256, 200);
        this.verificationStatus = verificationStatus;
        this.processingStatus = initialProcessingStatus(verificationStatus);
        this.processingAttempts = 0;
        this.receivedAt = Instant.now();
    }

    public static MetaWebhookEventEntity received(String objectType, String eventPayload, String payloadSha256, String signatureSha256, MetaOperationStatus status) {
        return new MetaWebhookEventEntity(objectType, eventPayload, payloadSha256, signatureSha256, status);
    }

    public void markProcessing() {
        this.processingStatus = MetaOperationStatus.PROCESSING;
        this.processingAttempts += 1;
        this.processingError = null;
    }

    public void markProcessed(Instant processedAt) {
        this.processingStatus = MetaOperationStatus.PROCESSED;
        this.lastProcessedAt = processedAt;
        this.nextProcessingAt = null;
        this.processingError = null;
    }

    public void markSkipped(Instant processedAt, String reason) {
        this.processingStatus = MetaOperationStatus.SKIPPED;
        this.lastProcessedAt = processedAt;
        this.nextProcessingAt = null;
        this.processingError = truncate(reason, 4000);
    }

    public void scheduleProcessingRetry(Instant nextProcessingAt, String error) {
        this.processingStatus = MetaOperationStatus.FAILED;
        this.nextProcessingAt = nextProcessingAt;
        this.processingError = truncate(error, 4000);
    }

    public void markDeadLetter(Instant processedAt, String error) {
        this.processingStatus = MetaOperationStatus.DEAD_LETTER;
        this.lastProcessedAt = processedAt;
        this.nextProcessingAt = null;
        this.processingError = truncate(error, 4000);
    }

    private static MetaOperationStatus initialProcessingStatus(MetaOperationStatus verificationStatus) {
        if (verificationStatus == MetaOperationStatus.RECEIVED || verificationStatus == MetaOperationStatus.VERIFIED) {
            return MetaOperationStatus.PENDING;
        }
        return MetaOperationStatus.SKIPPED;
    }

    private static boolean hasText(String value) {
        return value != null && !value.isBlank();
    }

    private static String truncate(String value, int length) {
        if (value == null || value.length() <= length) {
            return value;
        }
        return value.substring(0, length);
    }
}
