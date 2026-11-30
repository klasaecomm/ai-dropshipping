package dev.aidropshipping.metaadsexchange.meta.persistence;

import org.springframework.data.jpa.repository.JpaRepository;

import java.util.Optional;
import java.util.UUID;

public interface MetaAssetRepository extends JpaRepository<MetaAssetEntity, UUID> {

    Optional<MetaAssetEntity> findByIdAndOwnerUserIdAndMetaAccountId(UUID id, String ownerUserId, UUID metaAccountId);

    Optional<MetaAssetEntity> findByIdAndOwnerUserId(UUID id, String ownerUserId);

    Optional<MetaAssetEntity> findFirstByOwnerUserIdAndMetaAccountIdAndStoragePathOrderByCreatedAtDesc(
            String ownerUserId,
            UUID metaAccountId,
            String storagePath
    );

    Optional<MetaAssetEntity> findFirstByOwnerUserIdAndMetaAccountIdAndStoragePathAndUploadedMetaAccountIdOrderByCreatedAtDesc(
            String ownerUserId,
            UUID metaAccountId,
            String storagePath,
            String uploadedMetaAccountId
    );
}
