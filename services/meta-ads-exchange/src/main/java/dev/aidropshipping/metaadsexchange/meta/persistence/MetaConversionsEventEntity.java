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
@Table(name = "meta_conversions_events")
public class MetaConversionsEventEntity {

    @Id
    private UUID id;

    @Column(nullable = false)
    private String ownerUserId;

    @Column(nullable = false)
    private UUID metaAccountId;

    @Column(nullable = false)
    private String pixelId;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false)
    private MetaConversionEventSourceType eventSourceType;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false)
    private MetaConversionEventSourceChannel eventSourceChannel;

    @Column(nullable = false)
    private String eventName;

    private String eventId;

    @Column(nullable = false, length = 20000)
    private String requestPayload;

    @Column(length = 20000)
    private String responsePayload;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false)
    private MetaOperationStatus status;

    @Column(length = 4000)
    private String lastError;

    @Column(nullable = false)
    private int retryAttempts;

    @Column
    private Instant nextRetryAt;

    @Column
    private Instant lastRetryAt;

    @Column(length = 4000)
    private String retryMessage;

    @Column(nullable = false)
    private Instant createdAt;

    @Column(nullable = false)
    private Instant updatedAt;

    private MetaConversionsEventEntity(String ownerUserId, UUID metaAccountId, String pixelId,
                                       MetaConversionEventSourceType eventSourceType,
                                       MetaConversionEventSourceChannel eventSourceChannel,
                                       String eventName, String eventId, String requestPayload) {
        Instant now = Instant.now();
        this.id = UUID.randomUUID();
        this.ownerUserId = ownerUserId;
        this.metaAccountId = metaAccountId;
        this.pixelId = pixelId;
        this.eventSourceType = eventSourceType;
        this.eventSourceChannel = eventSourceChannel;
        this.eventName = eventName;
        this.eventId = eventId;
        this.requestPayload = truncate(requestPayload, 20000);
        this.status = MetaOperationStatus.PENDING;
        this.retryAttempts = 0;
        this.createdAt = now;
        this.updatedAt = now;
    }

    public static MetaConversionsEventEntity pending(String ownerUserId, UUID metaAccountId, String pixelId,
                                                     String eventName, String eventId, String requestPayload) {
        return pending(
                ownerUserId,
                metaAccountId,
                pixelId,
                MetaConversionEventSourceType.PIXEL,
                MetaConversionEventSourceChannel.SERVER,
                eventName,
                eventId,
                requestPayload
        );
    }

    public static MetaConversionsEventEntity pending(String ownerUserId, UUID metaAccountId, String pixelId,
                                                     MetaConversionEventSourceType eventSourceType,
                                                     MetaConversionEventSourceChannel eventSourceChannel,
                                                     String eventName, String eventId, String requestPayload) {
        return new MetaConversionsEventEntity(ownerUserId, metaAccountId, pixelId, eventSourceType, eventSourceChannel,
                eventName, eventId, requestPayload);
    }

    public void sent(String responsePayload) {
        this.status = MetaOperationStatus.SENT;
        this.responsePayload = truncate(responsePayload, 20000);
        this.lastError = null;
        this.nextRetryAt = null;
        this.retryMessage = null;
        this.updatedAt = Instant.now();
    }

    public void failed(String error) {
        this.status = MetaOperationStatus.FAILED;
        this.lastError = truncate(error, 4000);
        this.updatedAt = Instant.now();
    }

    public void scheduleRetry(Instant nextRetryAt, String message) {
        this.nextRetryAt = nextRetryAt;
        this.retryMessage = truncate(message, 4000);
        this.updatedAt = Instant.now();
    }

    public void markRetryAttempt(Instant now) {
        this.retryAttempts++;
        this.lastRetryAt = now;
        this.nextRetryAt = null;
        this.retryMessage = null;
        this.updatedAt = now;
    }

    private static String truncate(String value, int length) {
        if (value == null || value.length() <= length) {
            return value;
        }
        return value.substring(0, length);
    }
}
