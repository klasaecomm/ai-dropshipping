package dev.aidropshipping.metaadsexchange.meta.persistence;

import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;

import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

public interface MetaProductFeedUploadRepository extends JpaRepository<MetaProductFeedUploadEntity, UUID> {

    List<MetaProductFeedUploadEntity> findAllByOwnerUserIdAndMetaAccountIdAndProductFeedIdOrderByCreatedAtDesc(
            String ownerUserId,
            UUID metaAccountId,
            UUID productFeedId
    );

    Optional<MetaProductFeedUploadEntity> findByOwnerUserIdAndMetaAccountIdAndMetaUploadId(
            String ownerUserId,
            UUID metaAccountId,
            String metaUploadId
    );

    @Query("""
            select feed
            from MetaProductFeedEntity feed
            where feed.metaProductFeedId is not null
              and feed.status = dev.aidropshipping.metaadsexchange.meta.persistence.MetaOperationStatus.SENT
              and (feed.deletedAt is null)
              and (feed.lastSyncedAt is null or feed.lastSyncedAt <= :pollBefore)
            order by feed.updatedAt asc
            """)
    List<MetaProductFeedEntity> findFeedsDueForUploadPolling(Instant pollBefore, Pageable pageable);
}
