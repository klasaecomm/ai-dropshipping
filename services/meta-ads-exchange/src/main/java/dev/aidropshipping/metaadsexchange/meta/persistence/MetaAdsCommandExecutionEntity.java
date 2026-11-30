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
@Table(name = "meta_ads_command_executions")
public class MetaAdsCommandExecutionEntity {

    private static final int RESULT_MESSAGE_LIMIT = 4000;

    @Id
    private UUID id;

    @Column(nullable = false)
    private String idempotencyKey;

    @Column(nullable = false)
    private String ownerUserId;

    @Column(nullable = false)
    private String eventId;

    @Column(nullable = false)
    private String commandType;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false)
    private MetaAdsCommandExecutionStatus status;

    @Column
    private String resultStatus;

    @Column(length = 4000)
    private String resultMessage;

    @Column(length = 10000)
    private String targetId;

    @Column(nullable = false)
    private Instant createdAt;

    @Column(nullable = false)
    private Instant updatedAt;

    private MetaAdsCommandExecutionEntity(
            UUID id,
            String idempotencyKey,
            String ownerUserId,
            String eventId,
            String commandType,
            Instant now
    ) {
        this.id = id;
        this.idempotencyKey = idempotencyKey;
        this.ownerUserId = ownerUserId;
        this.eventId = eventId;
        this.commandType = commandType;
        this.status = MetaAdsCommandExecutionStatus.PROCESSING;
        this.createdAt = now;
        this.updatedAt = now;
    }

    public static MetaAdsCommandExecutionEntity start(
            String idempotencyKey,
            String ownerUserId,
            String eventId,
            String commandType
    ) {
        Instant now = Instant.now();
        return new MetaAdsCommandExecutionEntity(UUID.randomUUID(), idempotencyKey, ownerUserId, eventId, commandType, now);
    }

    public void complete(String resultStatus, String resultMessage, String targetId) {
        this.status = MetaAdsCommandExecutionStatus.COMPLETED;
        this.resultStatus = resultStatus;
        this.resultMessage = truncate(resultMessage);
        this.targetId = targetId;
        this.updatedAt = Instant.now();
    }

    public void fail(String resultStatus, String resultMessage, String targetId) {
        this.status = MetaAdsCommandExecutionStatus.FAILED;
        this.resultStatus = resultStatus;
        this.resultMessage = truncate(resultMessage);
        this.targetId = targetId;
        this.updatedAt = Instant.now();
    }

    private static String truncate(String value) {
        if (value == null || value.length() <= RESULT_MESSAGE_LIMIT) {
            return value;
        }
        return value.substring(0, RESULT_MESSAGE_LIMIT);
    }
}
