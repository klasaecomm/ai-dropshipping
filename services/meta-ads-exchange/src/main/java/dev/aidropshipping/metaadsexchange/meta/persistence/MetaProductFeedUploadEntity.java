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
@Table(name = "meta_product_feed_uploads")
public class MetaProductFeedUploadEntity {

    @Id
    private UUID id;

    @Column(nullable = false)
    private String ownerUserId;

    @Column(nullable = false)
    private UUID metaAccountId;

    @Column(nullable = false)
    private UUID catalogId;

    @Column(nullable = false)
    private UUID productFeedId;

    @Column(nullable = false)
    private String metaCatalogId;

    @Column(nullable = false)
    private String metaProductFeedId;

    @Column(nullable = false)
    private String metaUploadId;

    private String uploadStatus;

    private Long rowsReceived;

    private Long rowsProcessed;

    private Long rowsInvalid;

    private Long itemsInserted;

    private Long itemsUpdated;

    private Long itemsDeleted;

    private String startedAtText;

    private String endedAtText;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false)
    private MetaOperationStatus status;

    @Column(length = 20000)
    private String responsePayload;

    @Column(length = 4000)
    private String lastError;

    private Instant lastPolledAt;

    @Column(nullable = false)
    private Instant createdAt;

    @Column(nullable = false)
    private Instant updatedAt;

    private MetaProductFeedUploadEntity(MetaProductFeedEntity feed, String metaUploadId) {
        Instant now = Instant.now();
        this.id = UUID.randomUUID();
        this.ownerUserId = feed.getOwnerUserId();
        this.metaAccountId = feed.getMetaAccountId();
        this.catalogId = feed.getCatalogId();
        this.productFeedId = feed.getId();
        this.metaCatalogId = feed.getMetaCatalogId();
        this.metaProductFeedId = feed.getMetaProductFeedId();
        this.metaUploadId = metaUploadId;
        this.status = MetaOperationStatus.PENDING;
        this.createdAt = now;
        this.updatedAt = now;
    }

    public static MetaProductFeedUploadEntity create(MetaProductFeedEntity feed, String metaUploadId) {
        return new MetaProductFeedUploadEntity(feed, metaUploadId);
    }

    public void polled(MetaProductFeedUploadPoll poll) {
        this.uploadStatus = truncate(poll.uploadStatus(), 255);
        this.rowsReceived = poll.rowsReceived();
        this.rowsProcessed = poll.rowsProcessed();
        this.rowsInvalid = poll.rowsInvalid();
        this.itemsInserted = poll.itemsInserted();
        this.itemsUpdated = poll.itemsUpdated();
        this.itemsDeleted = poll.itemsDeleted();
        this.startedAtText = truncate(poll.startedAtText(), 255);
        this.endedAtText = truncate(poll.endedAtText(), 255);
        this.responsePayload = truncate(poll.responsePayload(), 20000);
        this.status = statusFromUploadStatus(uploadStatus);
        this.lastError = null;
        this.lastPolledAt = Instant.now();
        this.updatedAt = this.lastPolledAt;
    }

    public void failed(String error) {
        this.status = MetaOperationStatus.FAILED;
        this.lastError = truncate(error, 4000);
        this.lastPolledAt = Instant.now();
        this.updatedAt = this.lastPolledAt;
    }

    @lombok.Builder
    public record MetaProductFeedUploadPoll(
            String uploadStatus,
            Long rowsReceived,
            Long rowsProcessed,
            Long rowsInvalid,
            Long itemsInserted,
            Long itemsUpdated,
            Long itemsDeleted,
            String startedAtText,
            String endedAtText,
            String responsePayload
    ) {
    }

    private static MetaOperationStatus statusFromUploadStatus(String uploadStatus) {
        if (uploadStatus == null) {
            return MetaOperationStatus.PROCESSING;
        }
        String normalized = uploadStatus.trim().toUpperCase(java.util.Locale.ROOT);
        if (normalized.contains("ERROR") || normalized.contains("FAIL")) {
            return MetaOperationStatus.FAILED;
        }
        if (normalized.contains("FINISH") || normalized.contains("SUCCESS") || normalized.contains("COMPLETE")) {
            return MetaOperationStatus.PROCESSED;
        }
        return MetaOperationStatus.PROCESSING;
    }

    private static String truncate(String value, int length) {
        if (value == null || value.length() <= length) {
            return value;
        }
        return value.substring(0, length);
    }
}
