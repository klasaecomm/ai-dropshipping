package dev.aidropshipping.bffaimarketing.aliexpress;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.data.domain.PageRequest;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import dev.aidropshipping.bffaimarketing.config.RequestCorrelationFilter;

@Service
@RequiredArgsConstructor
@Slf4j
class AliExpressProductFulfillmentEventService {

    private static final int MAX_MESSAGE_LENGTH = 1000;

    private final AliExpressProductFulfillmentEventRepository repository;
    private final AliExpressProductFulfillmentEventMapper mapper;
    private final ObjectMapper objectMapper = new ObjectMapper();

    @Transactional(propagation = Propagation.REQUIRES_NEW)
    List<UUID> start(
            String externalOrderId,
            List<AliExpressBffController.OrderLineRequest> lines
    ) {
        Instant now = Instant.now();
        List<AliExpressProductFulfillmentEventEntity> events = lines.stream()
                .map(line -> newEvent(externalOrderId, line, now))
                .toList();
        List<UUID> eventIds = repository.saveAll(events).stream()
                .map(AliExpressProductFulfillmentEventEntity::getId)
                .toList();
        log.info(
                "AliExpress product fulfillment started externalOrderId={} eventCount={} correlationId={}",
                externalOrderId,
                eventIds.size(),
                RequestCorrelationFilter.currentId()
        );
        return eventIds;
    }

    @Transactional(propagation = Propagation.REQUIRES_NEW)
    void stage(List<UUID> eventIds, String stage) {
        update(eventIds, event -> event.setStage(stage));
    }

    @Transactional(propagation = Propagation.REQUIRES_NEW)
    void accepted(List<UUID> eventIds, Map<String, Object> response) {
        update(eventIds, event -> {
            event.setStage("ORDER_PERSISTENCE");
            event.setOutcome("ACCEPTED");
            event.setHttpStatus(HttpStatus.OK.value());
            event.setAliExpressOrderId(text(response.get("aliExpressOrderId")));
            event.setDetailsPayload(json(successDetails(response)));
            event.setCompletedAt(Instant.now());
        });
        log.info(
                "AliExpress product fulfillment accepted eventCount={} aliExpressOrderId={} correlationId={}",
                eventIds.size(),
                text(response.get("aliExpressOrderId")),
                RequestCorrelationFilter.currentId()
        );
    }

    @Transactional(propagation = Propagation.REQUIRES_NEW)
    void missingOrderId(List<UUID> eventIds, Map<String, Object> response) {
        update(eventIds, event -> {
            event.setOutcome("FAILED");
            event.setHttpStatus(HttpStatus.OK.value());
            event.setErrorCode("ALIEXPRESS_ORDER_ID_MISSING");
            event.setMessage("AliExpress response did not contain an order id");
            event.setDetailsPayload(json(successDetails(response)));
            event.setCompletedAt(Instant.now());
        });
        log.warn(
                "AliExpress product fulfillment response missing order id eventCount={} correlationId={}",
                eventIds.size(),
                RequestCorrelationFilter.currentId()
        );
    }

    @Transactional(propagation = Propagation.REQUIRES_NEW)
    void failed(List<UUID> eventIds, RuntimeException exception) {
        Failure failure = failure(exception);
        update(eventIds, event -> {
            event.setOutcome(failure.outcome());
            event.setHttpStatus(failure.httpStatus());
            event.setErrorCode(failure.errorCode());
            event.setExceptionType(exception.getClass().getSimpleName());
            event.setMessage(truncate(failure.message()));
            event.setDetailsPayload(json(failure.details()));
            event.setCompletedAt(Instant.now());
        });
        log.warn(
                "AliExpress product fulfillment failed eventCount={} outcome={} httpStatus={} errorCode={} "
                        + "exceptionType={} correlationId={}",
                eventIds.size(),
                failure.outcome(),
                failure.httpStatus(),
                failure.errorCode(),
                exception.getClass().getSimpleName(),
                RequestCorrelationFilter.currentId()
        );
    }

    @Transactional(readOnly = true)
    AliExpressProductFulfillmentEventsResponse eventsForProduct(String localProductId, int limit) {
        List<AliExpressProductFulfillmentEventResponse> events = repository
                .findAllByLocalProductIdOrderByCreatedAtDesc(localProductId.trim(), PageRequest.of(0, limit))
                .stream()
                .map(mapper::toResponse)
                .toList();
        return new AliExpressProductFulfillmentEventsResponse(localProductId.trim(), events);
    }

    private AliExpressProductFulfillmentEventEntity newEvent(
            String externalOrderId,
            AliExpressBffController.OrderLineRequest line,
            Instant now
    ) {
        AliExpressProductFulfillmentEventEntity event = new AliExpressProductFulfillmentEventEntity();
        event.setId(UUID.randomUUID());
        event.setLocalProductId(line.localProductId().trim());
        event.setExternalOrderId(externalOrderId);
        event.setQuantity(line.quantity());
        event.setStage("ADDRESS_VALIDATION");
        event.setOutcome("PROCESSING");
        event.setCorrelationId(RequestCorrelationFilter.currentId());
        event.setCreatedAt(now);
        return event;
    }

    private void update(
            List<UUID> eventIds,
            java.util.function.Consumer<AliExpressProductFulfillmentEventEntity> mutation
    ) {
        List<AliExpressProductFulfillmentEventEntity> events = repository.findAllById(eventIds);
        events.forEach(mutation);
        repository.saveAll(events);
    }

    private Failure failure(RuntimeException exception) {
        if (exception instanceof AliExpressAddressConfidenceException confidenceException) {
            return new Failure(
                    "REJECTED",
                    HttpStatus.UNPROCESSABLE_ENTITY.value(),
                    "ALIEXPRESS_ADDRESS_CONFIDENCE_TOO_LOW",
                    confidenceException.getMessage(),
                    Map.of(
                            "confidence", confidenceException.confidence(),
                            "requiredConfidence", confidenceException.requiredConfidence(),
                            "checks", confidenceException.checks(),
                            "suggestions", confidenceException.suggestions()
                    )
            );
        }
        if (exception instanceof AliExpressExchangeUpstreamException upstreamException) {
            int status = upstreamException.statusCode().value();
            Map<String, Object> body = map(upstreamException.body());
            String errorCode = firstText(body, "status", "code", "errorCode");
            String message = firstText(body, "message", "errorMessage");
            return new Failure(
                    upstreamException.statusCode().is4xxClientError() ? "REJECTED" : "FAILED",
                    status,
                    errorCode == null ? "ALIEXPRESS_UPSTREAM_ERROR" : errorCode,
                    message == null ? exception.getMessage() : message,
                    safeUpstreamDetails(body)
            );
        }
        return new Failure(
                "FAILED",
                null,
                "ALIEXPRESS_FULFILLMENT_FAILED",
                exception.getMessage(),
                Map.of()
        );
    }

    private Map<String, Object> successDetails(Map<String, Object> response) {
        Map<String, Object> details = new LinkedHashMap<>();
        copy(response, details, "status");
        copy(response, details, "aliExpressOrderId");
        return details;
    }

    private Map<String, Object> safeUpstreamDetails(Map<String, Object> body) {
        Map<String, Object> details = new LinkedHashMap<>();
        for (String key : List.of("status", "code", "errorCode", "message", "requestId", "field", "fields")) {
            copy(body, details, key);
        }
        return details;
    }

    private void copy(Map<String, Object> source, Map<String, Object> target, String key) {
        if (source.get(key) != null) {
            target.put(key, source.get(key));
        }
    }

    @SuppressWarnings("unchecked")
    private Map<String, Object> map(Object body) {
        if (body instanceof Map<?, ?> raw) {
            Map<String, Object> result = new LinkedHashMap<>();
            raw.forEach((key, value) -> result.put(String.valueOf(key), value));
            return result;
        }
        return Map.of();
    }

    private String firstText(Map<String, Object> values, String... keys) {
        for (String key : keys) {
            String value = text(values.get(key));
            if (value != null) {
                return value;
            }
        }
        return null;
    }

    private String text(Object value) {
        return value == null ? null : String.valueOf(value);
    }

    private String truncate(String value) {
        if (value == null || value.length() <= MAX_MESSAGE_LENGTH) {
            return value;
        }
        return value.substring(0, MAX_MESSAGE_LENGTH);
    }

    private String json(Object value) {
        try {
            return objectMapper.writeValueAsString(value);
        } catch (JsonProcessingException exception) {
            throw new IllegalStateException("Could not persist AliExpress product fulfillment event details", exception);
        }
    }

    private record Failure(
            String outcome,
            Integer httpStatus,
            String errorCode,
            String message,
            Map<String, Object> details
    ) {
    }
}
