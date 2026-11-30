package dev.aidropshipping.metaadsexchange.automation.persistence;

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
@Table(name = "alert_deliveries")
public class AlertDeliveryEntity {

    @Id
    private UUID id;

    @Column(nullable = false)
    private String ownerUserId;

    private UUID metaAccountId;
    private UUID recommendationId;
    private UUID executionId;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false)
    private AlertChannel channel;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false)
    private AlertDeliveryStatus status;

    @Column(nullable = false)
    private String eventType;

    @Column(nullable = false, length = 4000)
    private String message;

    @Column(length = 4000)
    private String lastError;

    @Column(nullable = false)
    private Instant createdAt;

    private Instant deliveredAt;

    private AlertDeliveryEntity(
            String ownerUserId,
            UUID metaAccountId,
            UUID recommendationId,
            UUID executionId,
            AlertChannel channel,
            AlertDeliveryStatus status,
            String eventType,
            String message,
            String lastError
    ) {
        this.id = UUID.randomUUID();
        this.ownerUserId = ownerUserId;
        this.metaAccountId = metaAccountId;
        this.recommendationId = recommendationId;
        this.executionId = executionId;
        this.channel = channel;
        this.status = status;
        this.eventType = eventType;
        this.message = truncate(message, 4000);
        this.lastError = truncate(lastError, 4000);
        this.createdAt = Instant.now();
        this.deliveredAt = status == AlertDeliveryStatus.SENT ? this.createdAt : null;
    }

    public static AlertDeliveryEntity create(
            String ownerUserId,
            UUID metaAccountId,
            UUID recommendationId,
            UUID executionId,
            AlertChannel channel,
            AlertDeliveryStatus status,
            String eventType,
            String message,
            String lastError
    ) {
        return new AlertDeliveryEntity(ownerUserId, metaAccountId, recommendationId, executionId, channel, status, eventType, message, lastError);
    }

    private static String truncate(String value, int length) {
        if (value == null || value.length() <= length) {
            return value;
        }
        return value.substring(0, length);
    }
}
