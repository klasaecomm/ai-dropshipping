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
@Table(name = "meta_webhook_subscriptions")
public class MetaWebhookSubscriptionEntity {

    @Id
    private UUID id;

    @Column(nullable = false)
    private String ownerUserId;

    @Column(nullable = false)
    private String objectType;

    @Column(nullable = false, length = 2000)
    private String callbackUrl;

    @Column(nullable = false, length = 2000)
    private String fieldsCsv;

    @Column(nullable = false)
    private boolean includeValues;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false)
    private MetaOperationStatus status;

    @Column(length = 20000)
    private String requestPayload;

    @Column(length = 20000)
    private String responsePayload;

    @Column(length = 4000)
    private String lastError;

    @Column(nullable = false)
    private Instant createdAt;

    @Column(nullable = false)
    private Instant updatedAt;

    private MetaWebhookSubscriptionEntity(String ownerUserId, String objectType, String callbackUrl, String fieldsCsv,
                                          boolean includeValues, String requestPayload) {
        Instant now = Instant.now();
        this.id = UUID.randomUUID();
        this.ownerUserId = ownerUserId;
        this.objectType = objectType;
        this.callbackUrl = truncate(callbackUrl, 2000);
        this.fieldsCsv = truncate(fieldsCsv, 2000);
        this.includeValues = includeValues;
        this.requestPayload = truncate(requestPayload, 20000);
        this.status = MetaOperationStatus.PENDING;
        this.createdAt = now;
        this.updatedAt = now;
    }

    public static MetaWebhookSubscriptionEntity pending(String ownerUserId, String objectType, String callbackUrl,
                                                        String fieldsCsv, boolean includeValues,
                                                        String requestPayload) {
        return new MetaWebhookSubscriptionEntity(ownerUserId, objectType, callbackUrl, fieldsCsv, includeValues,
                requestPayload);
    }

    public void sent(String responsePayload) {
        this.responsePayload = truncate(responsePayload, 20000);
        this.status = MetaOperationStatus.SENT;
        this.lastError = null;
        this.updatedAt = Instant.now();
    }

    public void failed(String error) {
        this.status = MetaOperationStatus.FAILED;
        this.lastError = truncate(error, 4000);
        this.updatedAt = Instant.now();
    }

    private static String truncate(String value, int length) {
        if (value == null || value.length() <= length) {
            return value;
        }
        return value.substring(0, length);
    }
}
