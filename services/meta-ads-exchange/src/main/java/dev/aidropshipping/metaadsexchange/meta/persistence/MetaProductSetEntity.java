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
@Table(name = "meta_product_sets")
public class MetaProductSetEntity {

    @Id
    private UUID id;

    @Column(nullable = false)
    private String ownerUserId;

    @Column(nullable = false)
    private UUID metaAccountId;

    @Column(nullable = false)
    private UUID catalogId;

    @Column(nullable = false)
    private String metaCatalogId;

    private String metaProductSetId;

    @Column(nullable = false)
    private String name;

    @Column(nullable = false, length = 4000)
    private String filterJson;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false)
    private MetaOperationStatus status;

    @Column(length = 20000)
    private String requestPayload;

    @Column(length = 20000)
    private String responsePayload;

    @Column(length = 4000)
    private String lastError;

    private Instant lastSyncedAt;

    private Instant deletedAt;

    @Column(nullable = false)
    private Instant createdAt;

    @Column(nullable = false)
    private Instant updatedAt;

    private MetaProductSetEntity(String ownerUserId, UUID metaAccountId, UUID catalogId, String metaCatalogId,
                                 String name, String filterJson, String requestPayload) {
        Instant now = Instant.now();
        this.id = UUID.randomUUID();
        this.ownerUserId = ownerUserId;
        this.metaAccountId = metaAccountId;
        this.catalogId = catalogId;
        this.metaCatalogId = metaCatalogId;
        this.name = name;
        this.filterJson = truncate(filterJson, 4000);
        this.requestPayload = truncate(requestPayload, 20000);
        this.status = MetaOperationStatus.PENDING;
        this.createdAt = now;
        this.updatedAt = now;
    }

    public static MetaProductSetEntity pending(String ownerUserId, UUID metaAccountId, UUID catalogId,
                                               String metaCatalogId, String name, String filterJson,
                                               String requestPayload) {
        return new MetaProductSetEntity(ownerUserId, metaAccountId, catalogId, metaCatalogId, name, filterJson,
                requestPayload);
    }

    public void sent(String metaProductSetId, String responsePayload) {
        this.metaProductSetId = metaProductSetId;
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

    public void updateRequested(String name, String filterJson, String requestPayload) {
        this.name = name;
        this.filterJson = truncate(filterJson, 4000);
        this.requestPayload = truncate(requestPayload, 20000);
        this.updatedAt = Instant.now();
    }

    public void updated(String responsePayload) {
        this.responsePayload = truncate(responsePayload, 20000);
        this.status = MetaOperationStatus.SENT;
        this.lastError = null;
        this.updatedAt = Instant.now();
    }

    public void synced(String name, String filterJson, String responsePayload) {
        if (hasText(name)) {
            this.name = name;
        }
        if (hasText(filterJson)) {
            this.filterJson = truncate(filterJson, 4000);
        }
        this.responsePayload = truncate(responsePayload, 20000);
        this.status = MetaOperationStatus.SENT;
        this.lastError = null;
        this.lastSyncedAt = Instant.now();
        this.updatedAt = this.lastSyncedAt;
    }

    public void deleted(String responsePayload) {
        this.responsePayload = truncate(responsePayload, 20000);
        this.status = MetaOperationStatus.DELETED;
        this.lastError = null;
        this.deletedAt = Instant.now();
        this.updatedAt = this.deletedAt;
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
