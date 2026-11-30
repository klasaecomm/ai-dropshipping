package dev.aidropshipping.metaadsexchange.meta.persistence;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.Query;

import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

public interface MetaProductFeedRepository extends JpaRepository<MetaProductFeedEntity, UUID> {

    List<MetaProductFeedEntity> findAllByOwnerUserIdAndMetaAccountIdAndCatalogIdOrderByCreatedAtDesc(
            String ownerUserId,
            UUID metaAccountId,
            UUID catalogId
    );

    Optional<MetaProductFeedEntity> findByIdAndOwnerUserIdAndMetaAccountIdAndCatalogId(
            UUID id,
            String ownerUserId,
            UUID metaAccountId,
            UUID catalogId
    );

    @Query("""
            select feed
            from MetaProductFeedEntity feed
            where feed.metaProductFeedId is not null
              and feed.status in (
                dev.aidropshipping.metaadsexchange.meta.persistence.MetaOperationStatus.SENT,
                dev.aidropshipping.metaadsexchange.meta.persistence.MetaOperationStatus.FAILED
              )
              and (feed.lastSyncedAt is null or feed.lastSyncedAt <= :syncBefore)
            order by feed.updatedAt asc
            """)
    List<MetaProductFeedEntity> findDueForSync(Instant syncBefore, Pageable pageable);
}
