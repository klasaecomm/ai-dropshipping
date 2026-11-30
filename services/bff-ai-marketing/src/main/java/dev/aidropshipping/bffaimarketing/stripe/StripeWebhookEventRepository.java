package dev.aidropshipping.bffaimarketing.stripe;

import java.time.Instant;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import org.springframework.transaction.annotation.Transactional;

interface StripeWebhookEventRepository extends JpaRepository<StripeWebhookEventEntity, String> {

    @Modifying(clearAutomatically = true, flushAutomatically = true)
    @Transactional
    @Query("""
            update StripeWebhookEventEntity event
               set event.status = 'PROCESSING',
                   event.errorMessage = null,
                   event.updatedAt = :claimedAt
             where event.eventId = :eventId
               and event.status = 'FAILED'
            """)
    int claimFailedEvent(
            @Param("eventId") String eventId,
            @Param("claimedAt") Instant claimedAt
    );
}
