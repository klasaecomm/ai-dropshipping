package dev.aidropshipping.metaadsexchange.meta.persistence;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import lombok.AccessLevel;
import lombok.Builder;
import lombok.Getter;
import lombok.NoArgsConstructor;

import java.time.Instant;
import java.util.UUID;

@Entity
@Getter
@NoArgsConstructor(access = AccessLevel.PROTECTED)
@Table(name = "meta_assets")
public class MetaAssetEntity {

    @Id
    private UUID id;

    @Column(nullable = false)
    private String ownerUserId;

    @Column(nullable = false)
    private UUID metaAccountId;

    @Column(nullable = false, length = 1000)
    private String storagePath;

    @Column
    private String originalFilename;

    @Column
    private String mimeType;

    @Column
    private Long sizeBytes;

    @Column
    private String checksum;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false)
    private MetaAssetType type;

    @Column
    private String metaImageHash;

    @Column
    private String metaVideoId;

    @Column
    private String uploadedMetaAccountId;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false)
    private MetaAssetStatus status;

    @Column(length = 4000)
    private String errorMessage;

    @Column(nullable = false)
    private Instant createdAt;

    @Column(nullable = false)
    private Instant updatedAt;

    private MetaAssetEntity(MetaAssetCreation creation, Instant now) {
        this.id = UUID.randomUUID();
        this.ownerUserId = creation.getOwnerUserId();
        this.metaAccountId = creation.getMetaAccountId();
        this.storagePath = creation.getStoragePath();
        this.originalFilename = creation.getOriginalFilename();
        this.mimeType = creation.getMimeType();
        this.sizeBytes = creation.getSizeBytes();
        this.checksum = creation.getChecksum();
        this.type = creation.getType();
        this.status = MetaAssetStatus.PENDING;
        this.createdAt = now;
        this.updatedAt = now;
    }

    public static MetaAssetEntity create(MetaAssetCreation creation) {
        return new MetaAssetEntity(creation, Instant.now());
    }

    public void markUploaded(String metaImageHash, String metaVideoId) {
        markUploaded(metaImageHash, metaVideoId, null);
    }

    public void markUploaded(String metaImageHash, String metaVideoId, String uploadedMetaAccountId) {
        this.metaImageHash = metaImageHash;
        this.metaVideoId = metaVideoId;
        this.uploadedMetaAccountId = uploadedMetaAccountId;
        this.status = MetaAssetStatus.UPLOADED;
        this.errorMessage = null;
        this.updatedAt = Instant.now();
    }

    public void markFailed(String errorMessage) {
        this.status = MetaAssetStatus.FAILED;
        this.errorMessage = errorMessage != null && errorMessage.length() > 4000
                ? errorMessage.substring(0, 4000)
                : errorMessage;
        this.updatedAt = Instant.now();
    }

    @Getter
    @Builder
    public static class MetaAssetCreation {
        private final String ownerUserId;
        private final UUID metaAccountId;
        private final String storagePath;
        private final String originalFilename;
        private final String mimeType;
        private final Long sizeBytes;
        private final String checksum;
        private final MetaAssetType type;
    }
}
