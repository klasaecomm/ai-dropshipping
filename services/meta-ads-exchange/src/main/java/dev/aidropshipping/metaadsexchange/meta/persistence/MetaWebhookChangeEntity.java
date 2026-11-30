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
@Table(name = "meta_webhook_changes")
public class MetaWebhookChangeEntity {

    @Id
    private UUID id;

    @Column(nullable = false)
    private UUID webhookEventId;

    @Column(nullable = false)
    private String objectType;

    @Column(nullable = false)
    private String entryId;

    @Column(nullable = false)
    private String changeField;

    @Column(nullable = false, length = 64)
    private String changePayloadSha256;

    @Column(nullable = false, length = 20000)
    private String changePayload;

    private Instant eventTime;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false)
    private MetaOperationStatus status;

    @Column(nullable = false)
    private Instant createdAt;

    private MetaWebhookChangeEntity(UUID webhookEventId, String objectType, String entryId, String changeField,
                                    String changePayloadSha256, String changePayload, Instant eventTime) {
        this.id = UUID.randomUUID();
        this.webhookEventId = webhookEventId;
        this.objectType = hasText(objectType) ? truncate(objectType, 255) : "unknown";
        this.entryId = hasText(entryId) ? truncate(entryId, 255) : "unknown";
        this.changeField = hasText(changeField) ? truncate(changeField, 255) : "unknown";
        this.changePayloadSha256 = truncate(changePayloadSha256, 64);
        this.changePayload = truncate(hasText(changePayload) ? changePayload : "{}", 20000);
        this.eventTime = eventTime;
        this.status = MetaOperationStatus.RECEIVED;
        this.createdAt = Instant.now();
    }

    public static MetaWebhookChangeEntity received(UUID webhookEventId, String objectType, String entryId,
                                                   String changeField, String changePayloadSha256,
                                                   String changePayload, Instant eventTime) {
        return new MetaWebhookChangeEntity(webhookEventId, objectType, entryId, changeField, changePayloadSha256,
                changePayload, eventTime);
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
