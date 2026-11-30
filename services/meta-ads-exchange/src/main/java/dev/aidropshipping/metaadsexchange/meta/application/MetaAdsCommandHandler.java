package dev.aidropshipping.metaadsexchange.meta.application;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import lombok.RequiredArgsConstructor;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;

@Component
@RequiredArgsConstructor
public class MetaAdsCommandHandler {

    private static final Logger log = LoggerFactory.getLogger(MetaAdsCommandHandler.class);

    private final ObjectMapper objectMapper;
    private final MetaAdManagementService managementService;
    private final MetaAdsCommandExecutionService executionService;

    public MetaAdManagementResult handle(String payload) {
        MetaAdsCommand command = readPayload(payload);
        validateEnvelope(command);

        MetaAdsCommandExecutionDecision decision = executionService.start(command);
        if (!decision.shouldExecute()) {
            log.info("Meta ads command event {} ignored as duplicate for user {} and idempotency key {}",
                    command.eventId(),
                    command.ownerUserId(),
                    command.idempotencyKey());
            return decision.previousResult();
        }

        MetaAdManagementResult result;
        try {
            result = managementService.execute(command);
        } catch (RuntimeException exception) {
            result = MetaAdManagementResult.failed("Command execution failed: " + exception.getMessage());
            executionService.finish(command.ownerUserId(), command.idempotencyKey(), result);
            log.warn("Meta ads command event {} failed with exception", command.eventId(), exception);
            return result;
        }

        executionService.finish(command.ownerUserId(), command.idempotencyKey(), result);
        if (result.status() == MetaAdManagementResult.Status.COMPLETED) {
            log.info("Meta ads command event {} completed: {}", command.eventId(), result.message());
        } else {
            log.warn("Meta ads command event {} finished with status {}: {}",
                    command.eventId(),
                    result.status(),
                    result.message());
        }
        return result;
    }

    private MetaAdsCommand readPayload(String payload) {
        try {
            return objectMapper.readValue(payload, MetaAdsCommand.class);
        } catch (JsonProcessingException exception) {
            throw new MetaAdsCommandPayloadException("Cannot deserialize Meta ads command payload", exception);
        }
    }

    private static void validateEnvelope(MetaAdsCommand command) {
        if (command.eventId() == null || command.eventId().isBlank()) {
            throw new MetaAdsCommandPayloadException("Meta ads command requires eventId");
        }
        if (command.ownerUserId() == null || command.ownerUserId().isBlank()) {
            throw new MetaAdsCommandPayloadException("Meta ads command requires ownerUserId");
        }
        if (command.idempotencyKey() == null || command.idempotencyKey().isBlank()) {
            throw new MetaAdsCommandPayloadException("Meta ads command requires idempotencyKey");
        }
        if (command.metaAccountId() == null) {
            throw new MetaAdsCommandPayloadException("Meta ads command requires metaAccountId");
        }
        if (command.type() == null) {
            throw new MetaAdsCommandPayloadException("Meta ads command requires type");
        }
    }
}
