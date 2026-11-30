package dev.aidropshipping.metaadsexchange.meta.persistence;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.Query;

import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

public interface MetaAudienceRepository extends JpaRepository<MetaAudienceEntity, UUID> {

    List<MetaAudienceEntity> findAllByOwnerUserIdAndMetaAccountIdOrderByCreatedAtDesc(String ownerUserId, UUID metaAccountId);

    Optional<MetaAudienceEntity> findByOwnerUserIdAndMetaAccountIdAndMetaAudienceId(String ownerUserId, UUID metaAccountId, String metaAudienceId);

    @Query("""
            select audience
            from MetaAudienceEntity audience
            where audience.metaAudienceId is not null
              and audience.status in (
                dev.aidropshipping.metaadsexchange.meta.persistence.MetaOperationStatus.SENT,
                dev.aidropshipping.metaadsexchange.meta.persistence.MetaOperationStatus.FAILED
              )
              and (audience.lastSyncedAt is null or audience.lastSyncedAt <= :syncBefore)
            order by audience.updatedAt asc
            """)
    List<MetaAudienceEntity> findDueForSync(Instant syncBefore, Pageable pageable);
}
