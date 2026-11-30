package dev.aidropshipping.metaadsexchange.meta.persistence;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Query;

import jakarta.persistence.LockModeType;
import java.time.Instant;
import java.util.Collection;
import java.util.List;
import java.util.UUID;

public interface MetaWebhookEventRepository extends JpaRepository<MetaWebhookEventEntity, UUID> {

    boolean existsByPayloadSha256AndVerificationStatusIn(String payloadSha256, Collection<MetaOperationStatus> statuses);

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("""
            select event
            from MetaWebhookEventEntity event
            where event.verificationStatus in (
                dev.aidropshipping.metaadsexchange.meta.persistence.MetaOperationStatus.RECEIVED,
                dev.aidropshipping.metaadsexchange.meta.persistence.MetaOperationStatus.VERIFIED
            )
              and event.processingStatus in (
                dev.aidropshipping.metaadsexchange.meta.persistence.MetaOperationStatus.PENDING,
                dev.aidropshipping.metaadsexchange.meta.persistence.MetaOperationStatus.FAILED
              )
              and event.processingAttempts < :maxAttempts
              and (event.nextProcessingAt is null or event.nextProcessingAt <= :now)
            order by event.receivedAt asc
            """)
    List<MetaWebhookEventEntity> findDueForProcessing(Instant now, int maxAttempts, Pageable pageable);
}
