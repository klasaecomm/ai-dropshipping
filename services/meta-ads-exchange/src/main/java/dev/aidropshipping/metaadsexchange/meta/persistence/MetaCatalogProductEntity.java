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
@Table(name = "meta_catalog_products")
public class MetaCatalogProductEntity {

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

    private String metaProductItemId;

    @Column(nullable = false)
    private String retailerId;

    @Column(nullable = false)
    private String name;

    @Column(nullable = false)
    private String availability;

    @Column(nullable = false)
    private String condition;

    @Column(nullable = false)
    private String price;

    @Column(nullable = false)
    private String currency;

    @Column(nullable = false, length = 2000)
    private String url;

    @Column(nullable = false, length = 2000)
    private String imageUrl;

    private String brand;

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

    private MetaCatalogProductEntity(MetaCatalogProductCreation creation) {
        Instant now = Instant.now();
        this.id = UUID.randomUUID();
        this.ownerUserId = creation.ownerUserId();
        this.metaAccountId = creation.metaAccountId();
        this.catalogId = creation.catalogId();
        this.metaCatalogId = creation.metaCatalogId();
        this.retailerId = creation.retailerId();
        this.name = creation.name();
        this.availability = creation.availability();
        this.condition = creation.condition();
        this.price = creation.price();
        this.currency = creation.currency();
        this.url = truncate(creation.url(), 2000);
        this.imageUrl = truncate(creation.imageUrl(), 2000);
        this.brand = creation.brand();
        this.requestPayload = truncate(creation.requestPayload(), 20000);
        this.status = MetaOperationStatus.PENDING;
        this.createdAt = now;
        this.updatedAt = now;
    }

    public static MetaCatalogProductEntity pending(MetaCatalogProductCreation creation) {
        return new MetaCatalogProductEntity(creation);
    }

    public void sent(String metaProductItemId, String responsePayload) {
        this.metaProductItemId = metaProductItemId;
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

    public void updateRequested(MetaCatalogProductUpdate update) {
        this.retailerId = update.retailerId();
        this.name = update.name();
        this.availability = update.availability();
        this.condition = update.condition();
        this.price = update.price();
        this.currency = update.currency();
        this.url = truncate(update.url(), 2000);
        this.imageUrl = truncate(update.imageUrl(), 2000);
        this.brand = update.brand();
        this.requestPayload = truncate(update.requestPayload(), 20000);
        this.updatedAt = Instant.now();
    }

    public void updated(String responsePayload) {
        this.responsePayload = truncate(responsePayload, 20000);
        this.status = MetaOperationStatus.SENT;
        this.lastError = null;
        this.updatedAt = Instant.now();
    }

    public void synced(MetaCatalogProductSync sync) {
        if (hasText(sync.retailerId())) {
            this.retailerId = sync.retailerId();
        }
        if (hasText(sync.name())) {
            this.name = sync.name();
        }
        if (hasText(sync.availability())) {
            this.availability = sync.availability();
        }
        if (hasText(sync.condition())) {
            this.condition = sync.condition();
        }
        if (hasText(sync.price())) {
            this.price = sync.price();
        }
        if (hasText(sync.currency())) {
            this.currency = sync.currency();
        }
        if (hasText(sync.url())) {
            this.url = truncate(sync.url(), 2000);
        }
        if (hasText(sync.imageUrl())) {
            this.imageUrl = truncate(sync.imageUrl(), 2000);
        }
        if (hasText(sync.brand())) {
            this.brand = sync.brand();
        }
        this.responsePayload = truncate(sync.responsePayload(), 20000);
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

    @lombok.Builder
    public record MetaCatalogProductCreation(
            String ownerUserId,
            UUID metaAccountId,
            UUID catalogId,
            String metaCatalogId,
            String retailerId,
            String name,
            String availability,
            String condition,
            String price,
            String currency,
            String url,
            String imageUrl,
            String brand,
            String requestPayload
    ) {
    }

    @lombok.Builder
    public record MetaCatalogProductUpdate(
            String retailerId,
            String name,
            String availability,
            String condition,
            String price,
            String currency,
            String url,
            String imageUrl,
            String brand,
            String requestPayload
    ) {
    }

    @lombok.Builder
    public record MetaCatalogProductSync(
            String retailerId,
            String name,
            String availability,
            String condition,
            String price,
            String currency,
            String url,
            String imageUrl,
            String brand,
            String responsePayload
    ) {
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
