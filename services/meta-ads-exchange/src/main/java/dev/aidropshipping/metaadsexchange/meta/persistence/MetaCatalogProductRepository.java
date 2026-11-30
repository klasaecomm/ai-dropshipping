package dev.aidropshipping.metaadsexchange.meta.persistence;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.Query;

import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

public interface MetaCatalogProductRepository extends JpaRepository<MetaCatalogProductEntity, UUID> {

    List<MetaCatalogProductEntity> findAllByOwnerUserIdAndMetaAccountIdAndCatalogIdOrderByCreatedAtDesc(
            String ownerUserId,
            UUID metaAccountId,
            UUID catalogId
    );

    Optional<MetaCatalogProductEntity> findByIdAndOwnerUserIdAndMetaAccountIdAndCatalogId(
            UUID id,
            String ownerUserId,
            UUID metaAccountId,
            UUID catalogId
    );

    @Query("""
            select product
            from MetaCatalogProductEntity product
            where product.metaProductItemId is not null
              and product.status in (
                dev.aidropshipping.metaadsexchange.meta.persistence.MetaOperationStatus.SENT,
                dev.aidropshipping.metaadsexchange.meta.persistence.MetaOperationStatus.FAILED
              )
              and (product.lastSyncedAt is null or product.lastSyncedAt <= :syncBefore)
            order by product.updatedAt asc
            """)
    List<MetaCatalogProductEntity> findDueForSync(Instant syncBefore, Pageable pageable);
}
