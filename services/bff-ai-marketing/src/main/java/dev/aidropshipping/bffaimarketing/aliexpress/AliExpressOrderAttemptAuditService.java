package dev.aidropshipping.bffaimarketing.aliexpress;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

@Service
@RequiredArgsConstructor
class AliExpressOrderAttemptAuditService {

    private final AliExpressOrderAttemptRepository repository;
    private final ObjectMapper objectMapper = new ObjectMapper();

    @Transactional(propagation = Propagation.REQUIRES_NEW)
    UUID start(String externalOrderId, String idempotencyKey, Map<String, Object> requestPayload) {
        AliExpressOrderAttemptEntity attempt = new AliExpressOrderAttemptEntity();
        attempt.setId(UUID.randomUUID());
        attempt.setExternalOrderId(externalOrderId);
        attempt.setIdempotencyKey(idempotencyKey);
        attempt.setStatus("PROCESSING");
        attempt.setRequestPayload(json(requestPayload));
        attempt.setStartedAt(Instant.now());
        return repository.save(attempt).getId();
    }

    @Transactional(propagation = Propagation.REQUIRES_NEW)
    void succeeded(UUID attemptId, Map<String, Object> responsePayload) {
        AliExpressOrderAttemptEntity attempt = repository.findById(attemptId).orElseThrow();
        attempt.setStatus("UPSTREAM_SUCCEEDED");
        attempt.setResponsePayload(json(responsePayload));
        attempt.setCompletedAt(Instant.now());
        repository.save(attempt);
    }

    @Transactional(propagation = Propagation.REQUIRES_NEW)
    void failed(UUID attemptId, RuntimeException exception) {
        AliExpressOrderAttemptEntity attempt = repository.findById(attemptId).orElseThrow();
        attempt.setStatus("UPSTREAM_FAILED");
        attempt.setErrorPayload(json(errorPayload(exception)));
        attempt.setCompletedAt(Instant.now());
        repository.save(attempt);
    }

    @Transactional(readOnly = true, propagation = Propagation.REQUIRES_NEW)
    Optional<Map<String, Object>> successfulResponse(String idempotencyKey) {
        if (idempotencyKey == null || idempotencyKey.isBlank()) {
            return Optional.empty();
        }
        return repository.findFirstByIdempotencyKeyAndStatusOrderByCompletedAtDesc(
                        idempotencyKey,
                        "UPSTREAM_SUCCEEDED"
                )
                .map(AliExpressOrderAttemptEntity::getResponsePayload)
                .filter(payload -> payload != null && !payload.isBlank())
                .map(this::map);
    }

    @Transactional(readOnly = true, propagation = Propagation.REQUIRES_NEW)
    boolean latestAttemptProvesCatalogRejection(String idempotencyKey) {
        return repository.findFirstByIdempotencyKeyOrderByStartedAtDesc(idempotencyKey)
                .filter(attempt -> "UPSTREAM_FAILED".equals(attempt.getStatus()))
                .map(AliExpressOrderAttemptEntity::getErrorPayload)
                .filter(payload -> payload != null && !payload.isBlank())
                .map(this::map)
                .filter(error -> Integer.valueOf(422).equals(error.get("upstreamStatus")))
                .map(error -> error.get("upstreamBody"))
                .filter(Map.class::isInstance)
                .map(Map.class::cast)
                .map(body -> "PRODUCT_CATALOG_VALIDATION_FAILED".equals(body.get("status")))
                .orElse(false);
    }

    private Map<String, Object> errorPayload(RuntimeException exception) {
        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("errorType", exception.getClass().getSimpleName());
        payload.put("message", exception.getMessage());
        if (exception instanceof AliExpressExchangeUpstreamException upstreamException) {
            payload.put("upstreamStatus", upstreamException.statusCode().value());
            payload.put("upstreamBody", upstreamException.body());
        }
        return payload;
    }

    private String json(Object value) {
        try {
            return objectMapper.writeValueAsString(value);
        } catch (JsonProcessingException exception) {
            throw new IllegalStateException("Could not persist AliExpress order attempt payload", exception);
        }
    }

    @SuppressWarnings("unchecked")
    private Map<String, Object> map(String payload) {
        try {
            return objectMapper.readValue(payload, Map.class);
        } catch (JsonProcessingException exception) {
            throw new IllegalStateException("Could not read AliExpress order attempt response", exception);
        }
    }
}
