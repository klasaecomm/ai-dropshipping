package dev.aidropshipping.metaadsexchange.meta.persistence;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.Query;

import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

public interface MetaCatalogRepository extends JpaRepository<MetaCatalogEntity, UUID> {

    List<MetaCatalogEntity> findAllByOwnerUserIdAndMetaAccountIdOrderByCreatedAtDesc(String ownerUserId, UUID metaAccountId);

    Optional<MetaCatalogEntity> findByIdAndOwnerUserIdAndMetaAccountId(UUID id, String ownerUserId, UUID metaAccountId);

    @Query("""
            select catalog
            from MetaCatalogEntity catalog
            where catalog.metaCatalogId is not null
              and catalog.status in (
                dev.aidropshipping.metaadsexchange.meta.persistence.MetaOperationStatus.SENT,
                dev.aidropshipping.metaadsexchange.meta.persistence.MetaOperationStatus.FAILED
              )
              and (catalog.lastSyncedAt is null or catalog.lastSyncedAt <= :syncBefore)
            order by catalog.updatedAt asc
            """)
    List<MetaCatalogEntity> findDueForSync(Instant syncBefore, Pageable pageable);
}
