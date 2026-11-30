package dev.aidropshipping.metaadsexchange.outbox.persistence;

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
@Table(name = "outbox_events")
public class OutboxEventEntity {

    @Id
    private UUID id;

    @Column(nullable = false)
    private String aggregateType;

    @Column(nullable = false)
    private String aggregateId;

    @Column(nullable = false)
    private String ownerUserId;

    @Column(nullable = false)
    private String eventType;

    @Column(nullable = false, length = 8000)
    private String payload;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false)
    private OutboxEventStatus status;

    @Column(nullable = false)
    private int attempts;

    @Column(nullable = false)
    private Instant nextAttemptAt;

    @Column
    private Instant lockedAt;

    @Column(nullable = false)
    private Instant createdAt;

    @Column
    private Instant processedAt;

    @Column(length = 4000)
    private String lastError;

    private OutboxEventEntity(
            UUID id,
            String aggregateType,
            String aggregateId,
            String ownerUserId,
            String eventType,
            String payload,
            Instant now
    ) {
        this.id = id;
        this.aggregateType = aggregateType;
        this.aggregateId = aggregateId;
        this.ownerUserId = ownerUserId;
        this.eventType = eventType;
        this.payload = payload;
        this.status = OutboxEventStatus.PENDING;
        this.attempts = 0;
        this.nextAttemptAt = now;
        this.createdAt = now;
    }

    public static OutboxEventEntity create(
            String aggregateType,
            String aggregateId,
            String ownerUserId,
            String eventType,
            String payload
    ) {
        return new OutboxEventEntity(UUID.randomUUID(), aggregateType, aggregateId, ownerUserId, eventType, payload, Instant.now());
    }

    public void markProcessing() {
        this.status = OutboxEventStatus.PROCESSING;
        this.lockedAt = Instant.now();
    }

    public void markPublished() {
        this.status = OutboxEventStatus.PUBLISHED;
        this.processedAt = Instant.now();
        this.lastError = null;
    }

    public void markFailed(String errorMessage, Instant nextAttemptAt) {
        this.status = OutboxEventStatus.FAILED;
        this.attempts++;
        this.lastError = errorMessage;
        this.nextAttemptAt = nextAttemptAt;
        this.lockedAt = null;
    }

    public void retry() {
        this.status = OutboxEventStatus.PENDING;
        this.lockedAt = null;
    }
}
