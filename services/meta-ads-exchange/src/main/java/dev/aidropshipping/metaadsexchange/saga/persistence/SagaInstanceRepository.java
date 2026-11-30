package dev.aidropshipping.metaadsexchange.saga.persistence;

import org.springframework.data.jpa.repository.JpaRepository;

import java.util.Optional;
import java.util.UUID;

public interface SagaInstanceRepository extends JpaRepository<SagaInstanceEntity, UUID> {

    Optional<SagaInstanceEntity> findByCorrelationId(String correlationId);

    Optional<SagaInstanceEntity> findByIdAndOwnerUserId(UUID id, String ownerUserId);
}
