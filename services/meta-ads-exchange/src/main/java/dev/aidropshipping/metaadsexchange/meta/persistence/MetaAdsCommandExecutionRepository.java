package dev.aidropshipping.metaadsexchange.meta.persistence;

import org.springframework.data.jpa.repository.JpaRepository;

import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

public interface MetaAdsCommandExecutionRepository extends JpaRepository<MetaAdsCommandExecutionEntity, UUID> {

    Optional<MetaAdsCommandExecutionEntity> findByOwnerUserIdAndIdempotencyKey(String ownerUserId, String idempotencyKey);

    List<MetaAdsCommandExecutionEntity> findTop100ByStatusAndUpdatedAtBeforeOrderByUpdatedAtAsc(
            MetaAdsCommandExecutionStatus status,
            Instant updatedAt
    );
}
