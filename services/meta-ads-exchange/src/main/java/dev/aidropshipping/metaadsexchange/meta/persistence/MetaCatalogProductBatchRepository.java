package dev.aidropshipping.metaadsexchange.meta.persistence;

import org.springframework.data.jpa.repository.JpaRepository;

import java.util.List;
import java.util.UUID;

public interface MetaCatalogProductBatchRepository extends JpaRepository<MetaCatalogProductBatchEntity, UUID> {

    List<MetaCatalogProductBatchEntity> findAllByOwnerUserIdAndMetaAccountIdAndCatalogIdOrderByCreatedAtDesc(
            String ownerUserId,
            UUID metaAccountId,
            UUID catalogId
    );
}
