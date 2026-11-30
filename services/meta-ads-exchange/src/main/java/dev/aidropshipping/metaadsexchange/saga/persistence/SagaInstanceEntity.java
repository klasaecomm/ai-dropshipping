package dev.aidropshipping.metaadsexchange.saga.persistence;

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
@Table(name = "saga_instances")
public class SagaInstanceEntity {

    @Id
    private UUID id;

    @Column(nullable = false)
    private String sagaType;

    @Column(nullable = false)
    private String correlationId;

    @Column(nullable = false)
    private String ownerUserId;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false)
    private SagaStatus status;

    @Column(nullable = false)
    private String currentStep;

    @Column(nullable = false, length = 8000)
    private String payload;

    @Column(nullable = false)
    private Instant createdAt;

    @Column(nullable = false)
    private Instant updatedAt;

    @Column
    private Instant completedAt;

    @Column(length = 4000)
    private String lastError;

    private SagaInstanceEntity(
            UUID id,
            String sagaType,
            String correlationId,
            String ownerUserId,
            String currentStep,
            String payload,
            Instant now
    ) {
        this.id = id;
        this.sagaType = sagaType;
        this.correlationId = correlationId;
        this.ownerUserId = ownerUserId;
        this.currentStep = currentStep;
        this.payload = payload;
        this.status = SagaStatus.STARTED;
        this.createdAt = now;
        this.updatedAt = now;
    }

    public static SagaInstanceEntity start(
            String sagaType,
            String correlationId,
            String ownerUserId,
            String currentStep,
            String payload
    ) {
        Instant now = Instant.now();
        return new SagaInstanceEntity(UUID.randomUUID(), sagaType, correlationId, ownerUserId, currentStep, payload, now);
    }

    public void advanceTo(String currentStep) {
        this.currentStep = currentStep;
        this.updatedAt = Instant.now();
    }

    public void complete() {
        this.status = SagaStatus.COMPLETED;
        this.currentStep = "COMPLETED";
        this.completedAt = Instant.now();
        this.updatedAt = this.completedAt;
        this.lastError = null;
    }

    public void fail(String errorMessage) {
        this.status = SagaStatus.FAILED;
        this.currentStep = "FAILED";
        this.lastError = errorMessage;
        this.completedAt = Instant.now();
        this.updatedAt = this.completedAt;
    }
}
