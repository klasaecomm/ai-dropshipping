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
@Table(name = "meta_catalogs")
public class MetaCatalogEntity {

    @Id
    private UUID id;

    @Column(nullable = false)
    private String ownerUserId;

    @Column(nullable = false)
    private UUID metaAccountId;

    @Column(nullable = false)
    private String businessId;

    private String metaCatalogId;

    @Column(nullable = false)
    private String name;

    private String vertical;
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

    private MetaCatalogEntity(String ownerUserId, UUID metaAccountId, String businessId, String name,
                              String vertical, String requestPayload) {
        Instant now = Instant.now();
        this.id = UUID.randomUUID();
        this.ownerUserId = ownerUserId;
        this.metaAccountId = metaAccountId;
        this.businessId = businessId;
        this.name = name;
        this.vertical = vertical;
        this.requestPayload = truncate(requestPayload, 20000);
        this.status = MetaOperationStatus.PENDING;
        this.createdAt = now;
        this.updatedAt = now;
    }

    public static MetaCatalogEntity pending(String ownerUserId, UUID metaAccountId, String businessId, String name,
                                            String vertical, String requestPayload) {
        return new MetaCatalogEntity(ownerUserId, metaAccountId, businessId, name, vertical, requestPayload);
    }

    public void sent(String metaCatalogId, String responsePayload) {
        this.metaCatalogId = metaCatalogId;
        this.responsePayload = truncate(responsePayload, 20000);
        this.status = MetaOperationStatus.SENT;
        this.lastError = null;
        this.updatedAt = Instant.now();
    }

    public void updateRequested(String name, String vertical, String requestPayload) {
        this.name = name;
        this.vertical = vertical;
        this.requestPayload = truncate(requestPayload, 20000);
        this.updatedAt = Instant.now();
    }

    public void updated(String responsePayload) {
        this.responsePayload = truncate(responsePayload, 20000);
        this.status = MetaOperationStatus.SENT;
        this.lastError = null;
        this.updatedAt = Instant.now();
    }

    public void synced(String name, String vertical, String responsePayload) {
        if (hasText(name)) {
            this.name = name;
        }
        if (hasText(vertical)) {
            this.vertical = vertical;
        }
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
