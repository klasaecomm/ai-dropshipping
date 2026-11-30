package dev.aidropshipping.metaadsexchange.meta.persistence;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Query;

import jakarta.persistence.LockModeType;
import java.time.Instant;
import java.util.List;
import java.util.Collection;
import java.util.Optional;
import java.util.UUID;

public interface MetaFullLaunchRequestRepository extends JpaRepository<MetaFullLaunchRequestEntity, UUID> {

    org.springframework.data.domain.Page<MetaFullLaunchRequestEntity> findAllByOwnerUserIdAndMetaAccountIdOrderByCreatedAtDescIdDesc(String owner, UUID accountId, Pageable page);
    org.springframework.data.domain.Page<MetaFullLaunchRequestEntity> findAllByOwnerUserIdAndMetaAccountIdAndProductIdOrderByCreatedAtDescIdDesc(String owner, UUID accountId, String productId, Pageable page);

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select request from MetaFullLaunchRequestEntity request where request.id = :id")
    Optional<MetaFullLaunchRequestEntity> findByIdForExecution(UUID id);

    List<MetaFullLaunchRequestEntity> findAllByOwnerUserIdAndMetaAccountIdAndMetaCampaignIdIn(
            String ownerUserId, UUID metaAccountId, Collection<String> metaCampaignIds);

    Optional<MetaFullLaunchRequestEntity> findByOwnerUserIdAndMetaAccountIdAndIdempotencyKey(
            String ownerUserId,
            UUID metaAccountId,
            String idempotencyKey
    );

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("""
            select request
            from MetaFullLaunchRequestEntity request
            where request.status = dev.aidropshipping.metaadsexchange.meta.persistence.MetaRequestStatus.FAILED
              and request.retryAttempts < :maxAttempts
              and request.nextRetryAt is not null
              and request.nextRetryAt <= :now
            order by request.nextRetryAt asc
            """)
    List<MetaFullLaunchRequestEntity> findDueRetries(Instant now, int maxAttempts, Pageable pageable);
}
