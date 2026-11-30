package dev.aidropshipping.metaadsexchange.meta.persistence;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Query;

import jakarta.persistence.LockModeType;
import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

public interface MetaConversionsEventRepository extends JpaRepository<MetaConversionsEventEntity, UUID> {

    Optional<MetaConversionsEventEntity> findFirstByOwnerUserIdAndMetaAccountIdAndPixelIdAndEventNameAndEventIdAndStatusOrderByCreatedAtDesc(
            String ownerUserId,
            UUID metaAccountId,
            String pixelId,
            String eventName,
            String eventId,
            MetaOperationStatus status
    );

    Optional<MetaConversionsEventEntity> findFirstByOwnerUserIdAndMetaAccountIdAndPixelIdAndEventSourceTypeAndEventNameAndEventIdAndStatusOrderByCreatedAtDesc(
            String ownerUserId,
            UUID metaAccountId,
            String pixelId,
            MetaConversionEventSourceType eventSourceType,
            String eventName,
            String eventId,
            MetaOperationStatus status
    );

    List<MetaConversionsEventEntity> findAllByOwnerUserIdAndMetaAccountIdAndCreatedAtBetweenAndEventIdIsNotNull(
            String ownerUserId,
            UUID metaAccountId,
            Instant createdAtFrom,
            Instant createdAtTo
    );

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("""
            select event
            from MetaConversionsEventEntity event
            where event.status = dev.aidropshipping.metaadsexchange.meta.persistence.MetaOperationStatus.FAILED
              and event.retryAttempts < :maxAttempts
              and event.nextRetryAt is not null
              and event.nextRetryAt <= :now
            order by event.nextRetryAt asc
            """)
    List<MetaConversionsEventEntity> findDueRetries(Instant now, int maxAttempts, Pageable pageable);
}
