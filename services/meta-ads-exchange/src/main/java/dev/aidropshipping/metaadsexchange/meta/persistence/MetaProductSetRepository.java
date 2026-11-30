package dev.aidropshipping.metaadsexchange.meta.persistence;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.Query;

import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

public interface MetaProductSetRepository extends JpaRepository<MetaProductSetEntity, UUID> {

    List<MetaProductSetEntity> findAllByOwnerUserIdAndMetaAccountIdAndCatalogIdOrderByCreatedAtDesc(
            String ownerUserId,
            UUID metaAccountId,
            UUID catalogId
    );

    Optional<MetaProductSetEntity> findByIdAndOwnerUserIdAndMetaAccountId(UUID id, String ownerUserId, UUID metaAccountId);

    Optional<MetaProductSetEntity> findByIdAndOwnerUserIdAndMetaAccountIdAndCatalogId(
            UUID id,
            String ownerUserId,
            UUID metaAccountId,
            UUID catalogId
    );

    @Query("""
            select productSet
            from MetaProductSetEntity productSet
            where productSet.metaProductSetId is not null
              and productSet.status in (
                dev.aidropshipping.metaadsexchange.meta.persistence.MetaOperationStatus.SENT,
                dev.aidropshipping.metaadsexchange.meta.persistence.MetaOperationStatus.FAILED
              )
              and (productSet.lastSyncedAt is null or productSet.lastSyncedAt <= :syncBefore)
            order by productSet.updatedAt asc
            """)
    List<MetaProductSetEntity> findDueForSync(Instant syncBefore, Pageable pageable);
}
