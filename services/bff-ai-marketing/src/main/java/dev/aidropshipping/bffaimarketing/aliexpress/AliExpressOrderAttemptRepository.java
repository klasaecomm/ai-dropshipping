package dev.aidropshipping.bffaimarketing.aliexpress;

import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;

interface AliExpressOrderAttemptRepository extends JpaRepository<AliExpressOrderAttemptEntity, UUID> {

    List<AliExpressOrderAttemptEntity> findAllByExternalOrderIdOrderByStartedAt(String externalOrderId);

    Optional<AliExpressOrderAttemptEntity> findFirstByIdempotencyKeyAndStatusOrderByCompletedAtDesc(
            String idempotencyKey,
            String status
    );

    Optional<AliExpressOrderAttemptEntity> findFirstByIdempotencyKeyOrderByStartedAtDesc(String idempotencyKey);
}
