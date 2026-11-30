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

import java.math.BigDecimal;
import java.time.Instant;
import java.util.UUID;

@Entity
@Getter
@NoArgsConstructor(access = AccessLevel.PROTECTED)
@Table(name = "meta_audiences")
public class MetaAudienceEntity {

    @Id
    private UUID id;

    @Column(nullable = false)
    private String ownerUserId;

    @Column(nullable = false)
    private UUID metaAccountId;

    private String metaAudienceId;

    @Column(nullable = false)
    private String name;

    @Column(length = 1000)
    private String description;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false)
    private MetaAudienceType audienceType;

    private String subtype;
    private String sourceAudienceId;
    private String country;
    private BigDecimal ratio;
    private Integer retentionDays;
    private String operationStatus;
    private String deliveryStatus;
    private Long approximateCount;
    private Instant lastSyncedAt;
    private Instant deletedAt;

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

    private MetaAudienceEntity(String ownerUserId, UUID metaAccountId, String name, String description, MetaAudienceType audienceType,
                               String subtype, String sourceAudienceId, String country, BigDecimal ratio,
                               Integer retentionDays, String requestPayload) {
        Instant now = Instant.now();
        this.id = UUID.randomUUID();
        this.ownerUserId = ownerUserId;
        this.metaAccountId = metaAccountId;
        this.name = name;
        this.description = truncate(description, 1000);
        this.audienceType = audienceType;
        this.subtype = subtype;
        this.sourceAudienceId = sourceAudienceId;
        this.country = country;
        this.ratio = ratio;
        this.retentionDays = retentionDays;
        this.requestPayload = truncate(requestPayload, 20000);
        this.status = MetaOperationStatus.PENDING;
        this.createdAt = now;
        this.updatedAt = now;
    }

    public static MetaAudienceEntity pending(String ownerUserId, UUID metaAccountId, String name, String description, MetaAudienceType audienceType,
                                             String subtype, String sourceAudienceId, String country, BigDecimal ratio,
                                             Integer retentionDays, String requestPayload) {
        return new MetaAudienceEntity(ownerUserId, metaAccountId, name, description, audienceType, subtype, sourceAudienceId,
                country, ratio, retentionDays, requestPayload);
    }

    public void sent(String metaAudienceId, String responsePayload) {
        this.metaAudienceId = metaAudienceId;
        this.responsePayload = truncate(responsePayload, 20000);
        this.status = MetaOperationStatus.SENT;
        this.lastError = null;
        this.updatedAt = Instant.now();
    }

    public void updateRequested(String name, String description, Integer retentionDays, String requestPayload) {
        this.name = name;
        this.description = truncate(description, 1000);
        this.retentionDays = retentionDays;
        this.requestPayload = truncate(requestPayload, 20000);
        this.updatedAt = Instant.now();
    }

    public void updated(String responsePayload) {
        this.responsePayload = truncate(responsePayload, 20000);
        this.status = MetaOperationStatus.SENT;
        this.lastError = null;
        this.updatedAt = Instant.now();
    }

    public void synced(String name, String subtype, String operationStatus, String deliveryStatus, Long approximateCount,
                       String responsePayload) {
        if (hasText(name)) {
            this.name = name;
        }
        if (hasText(subtype)) {
            this.subtype = subtype;
        }
        this.operationStatus = truncate(operationStatus, 255);
        this.deliveryStatus = truncate(deliveryStatus, 255);
        this.approximateCount = approximateCount;
        this.responsePayload = truncate(responsePayload, 20000);
        this.lastSyncedAt = Instant.now();
        this.lastError = null;
        this.updatedAt = Instant.now();
    }

    public void deleted(String responsePayload) {
        this.responsePayload = truncate(responsePayload, 20000);
        this.status = MetaOperationStatus.DELETED;
        this.deletedAt = Instant.now();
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

    private static boolean hasText(String value) {
        return value != null && !value.isBlank();
    }
}
