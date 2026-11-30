package dev.aidropshipping.aliexpressexchange.infrastructure.persistence;

import java.time.Instant;
import java.util.Optional;
import lombok.RequiredArgsConstructor;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import dev.aidropshipping.aliexpressexchange.domain.model.AliExpressOrderConflictException;
import dev.aidropshipping.aliexpressexchange.domain.model.PlacedAliExpressOrder;
import dev.aidropshipping.aliexpressexchange.domain.port.AliExpressOrderCommandPort;

@Component
@RequiredArgsConstructor
class DatabaseAliExpressOrderCommandAdapter implements AliExpressOrderCommandPort {

    private static final String SUBMITTING = "SUBMITTING";
    private static final String SUCCEEDED = "SUCCEEDED";
    private static final String KNOWN_REJECTED = "KNOWN_REJECTED";
    private static final String UNKNOWN = "UNKNOWN";

    private final JpaAliExpressOrderCommandRepository repository;

    @Override
    @Transactional(readOnly = true, propagation = Propagation.REQUIRES_NEW)
    public Optional<PlacedAliExpressOrder> findSucceeded(String externalOrderId, String requestFingerprint) {
        // SUCCEEDED is immutable; read its receipt before consulting mutable catalog/source data.
        return repository.findById(externalOrderId).filter(command -> SUCCEEDED.equals(command.getStatus())).map(command -> {
            if (!requestFingerprint.equals(command.getRequestFingerprint())) {
                throw new AliExpressOrderConflictException(externalOrderId);
            }
            return new PlacedAliExpressOrder(command.getAliExpressOrderId(), command.getRawResponse());
        });
    }

    @Override
    @Transactional(propagation = Propagation.REQUIRES_NEW)
    public Optional<PlacedAliExpressOrder> reserve(String externalOrderId, String requestFingerprint) {
        Optional<AliExpressOrderCommandEntity> current = repository.findForUpdate(externalOrderId);
        if (current.isPresent()) {
            AliExpressOrderCommandEntity command = current.orElseThrow();
            if (SUCCEEDED.equals(command.getStatus())) {
                if (!requestFingerprint.equals(command.getRequestFingerprint())) {
                    throw new AliExpressOrderConflictException(externalOrderId);
                }
                return Optional.of(new PlacedAliExpressOrder(
                        command.getAliExpressOrderId(),
                        command.getRawResponse()
                ));
            }
            if (KNOWN_REJECTED.equals(command.getStatus())) {
                rearm(command, requestFingerprint);
                return Optional.empty();
            }
            throw new AliExpressOrderConflictException(externalOrderId);
        }

        Instant now = Instant.now();
        AliExpressOrderCommandEntity command = new AliExpressOrderCommandEntity();
        command.setExternalOrderId(externalOrderId);
        command.setRequestFingerprint(requestFingerprint);
        command.setStatus(SUBMITTING);
        command.setAttemptCount(1);
        command.setCreatedAt(now);
        command.setUpdatedAt(now);
        command.setInsertPending(true);
        try {
            repository.saveAndFlush(command);
        } catch (DataIntegrityViolationException exception) {
            throw new AliExpressOrderConflictException(externalOrderId);
        }
        return Optional.empty();
    }

    @Override
    @Transactional(propagation = Propagation.REQUIRES_NEW)
    public void markSucceeded(String externalOrderId, String requestFingerprint, PlacedAliExpressOrder order) {
        AliExpressOrderCommandEntity command = ownedCommand(externalOrderId, requestFingerprint);
        command.setStatus(SUCCEEDED);
        command.setAliExpressOrderId(order.aliExpressOrderId());
        command.setRawResponse(order.rawResponse());
        command.setLastError(null);
        command.setUpdatedAt(Instant.now());
    }

    @Override
    @Transactional(propagation = Propagation.REQUIRES_NEW)
    public void markKnownRejected(String externalOrderId, String requestFingerprint, RuntimeException rejection) {
        finishFailure(externalOrderId, requestFingerprint, KNOWN_REJECTED, rejection);
    }

    @Override
    @Transactional(propagation = Propagation.REQUIRES_NEW)
    public void markUnknown(String externalOrderId, String requestFingerprint, RuntimeException failure) {
        finishFailure(externalOrderId, requestFingerprint, UNKNOWN, failure);
    }

    private void rearm(AliExpressOrderCommandEntity command, String requestFingerprint) {
        command.setRequestFingerprint(requestFingerprint);
        command.setStatus(SUBMITTING);
        command.setAliExpressOrderId(null);
        command.setRawResponse(null);
        command.setLastError(null);
        command.setAttemptCount(command.getAttemptCount() + 1);
        command.setUpdatedAt(Instant.now());
    }

    private void finishFailure(
            String externalOrderId,
            String requestFingerprint,
            String status,
            RuntimeException failure
    ) {
        AliExpressOrderCommandEntity command = ownedCommand(externalOrderId, requestFingerprint);
        command.setStatus(status);
        String message = failure.getClass().getSimpleName() + ": " + String.valueOf(failure.getMessage());
        command.setLastError(message.substring(0, Math.min(2000, message.length())));
        command.setUpdatedAt(Instant.now());
    }

    private AliExpressOrderCommandEntity ownedCommand(String externalOrderId, String requestFingerprint) {
        AliExpressOrderCommandEntity command = repository.findForUpdate(externalOrderId)
                .orElseThrow(() -> new IllegalStateException("AliExpress order command was not reserved"));
        if (!requestFingerprint.equals(command.getRequestFingerprint()) || !SUBMITTING.equals(command.getStatus())) {
            throw new AliExpressOrderConflictException(externalOrderId);
        }
        return command;
    }
}
