package dev.aidropshipping.metaadsexchange.meta.application;

import lombok.RequiredArgsConstructor;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAdsCommandExecutionEntity;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAdsCommandExecutionRepository;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAdsCommandExecutionStatus;

import java.time.Duration;
import java.time.Instant;
import java.util.List;

@Service
@RequiredArgsConstructor
public class MetaAdsCommandExecutionService {

    private final MetaAdsCommandExecutionRepository repository;

    public MetaAdsCommandExecutionDecision start(MetaAdsCommand command) {
        String idempotencyKey = command.idempotencyKey();
        String ownerUserId = command.ownerUserId();
        return repository.findByOwnerUserIdAndIdempotencyKey(ownerUserId, idempotencyKey)
                .map(existing -> MetaAdsCommandExecutionDecision.duplicate(toResult(existing)))
                .orElseGet(() -> {
                    try {
                        repository.saveAndFlush(MetaAdsCommandExecutionEntity.start(
                                idempotencyKey,
                                ownerUserId,
                                command.eventId(),
                                command.type().name()
                        ));
                        return MetaAdsCommandExecutionDecision.execute();
                    } catch (DataIntegrityViolationException exception) {
                        return repository.findByOwnerUserIdAndIdempotencyKey(ownerUserId, idempotencyKey)
                                .map(existing -> MetaAdsCommandExecutionDecision.duplicate(toResult(existing)))
                                .orElseThrow(() -> exception);
                    }
                });
    }

    @Transactional
    public void finish(String ownerUserId, String idempotencyKey, MetaAdManagementResult result) {
        MetaAdsCommandExecutionEntity execution = repository.findByOwnerUserIdAndIdempotencyKey(ownerUserId, idempotencyKey)
                .orElseThrow(() -> new IllegalStateException("Meta ads command execution not found: " + idempotencyKey));

        if (result.status() == MetaAdManagementResult.Status.COMPLETED) {
            execution.complete(result.status().name(), result.message(), result.targetId());
        } else {
            execution.fail(result.status().name(), result.message(), result.targetId());
        }
    }

    @Transactional
    public int markTimedOutProcessingAsFailed(Duration processingTimeout) {
        if (processingTimeout == null || processingTimeout.isNegative()) {
            throw new IllegalArgumentException("processingTimeout must be zero or positive");
        }

        Instant staleBefore = Instant.now().minus(processingTimeout);
        List<MetaAdsCommandExecutionEntity> staleExecutions =
                repository.findTop100ByStatusAndUpdatedAtBeforeOrderByUpdatedAtAsc(
                        MetaAdsCommandExecutionStatus.PROCESSING,
                        staleBefore
                );

        staleExecutions.forEach(execution -> execution.fail(
                MetaAdManagementResult.Status.FAILED.name(),
                "Command processing timed out after " + processingTimeout,
                execution.getTargetId()
        ));
        return staleExecutions.size();
    }

    private static MetaAdManagementResult toResult(MetaAdsCommandExecutionEntity execution) {
        if (execution.getStatus() == MetaAdsCommandExecutionStatus.PROCESSING) {
            return MetaAdManagementResult.duplicate(
                    "Command is already being processed",
                    execution.getIdempotencyKey()
            );
        }

        MetaAdManagementResult.Status resultStatus = MetaAdManagementResult.Status.valueOf(execution.getResultStatus());
        return new MetaAdManagementResult(
                resultStatus,
                "Duplicate command ignored. Previous result: " + execution.getResultMessage(),
                execution.getTargetId()
        );
    }
}
