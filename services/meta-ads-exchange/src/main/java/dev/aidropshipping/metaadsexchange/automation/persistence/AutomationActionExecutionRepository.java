package dev.aidropshipping.metaadsexchange.automation.persistence;

import org.springframework.data.jpa.repository.JpaRepository;

import java.util.List;
import java.util.Optional;
import java.util.UUID;

public interface AutomationActionExecutionRepository extends JpaRepository<AutomationActionExecutionEntity, UUID> {

    List<AutomationActionExecutionEntity> findTop100ByStatusAndUpdatedAtBeforeOrderByUpdatedAtAsc(
            AutomationActionExecutionStatus status, java.time.Instant before);

    Optional<AutomationActionExecutionEntity> findByOwnerUserIdAndIdempotencyKey(String ownerUserId, String idempotencyKey);

    Optional<AutomationActionExecutionEntity> findFirstByRecommendationIdOrderByCreatedAtAsc(UUID recommendationId);

    List<AutomationActionExecutionEntity> findAllByOwnerUserIdAndMetaAccountIdOrderByCreatedAtDesc(String ownerUserId, UUID metaAccountId);
}
