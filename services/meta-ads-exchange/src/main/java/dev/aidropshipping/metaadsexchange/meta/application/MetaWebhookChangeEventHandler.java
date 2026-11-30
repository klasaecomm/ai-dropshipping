package dev.aidropshipping.metaadsexchange.meta.application;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import lombok.RequiredArgsConstructor;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.stereotype.Component;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaWebhookChangeEntity;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaWebhookChangeRepository;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaWebhookEventEntity;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;

@Component
@Order(Ordered.HIGHEST_PRECEDENCE)
@RequiredArgsConstructor
class MetaWebhookChangeEventHandler implements MetaWebhookEventHandler {

    private final ObjectMapper objectMapper;
    private final MetaWebhookChangeRepository repository;
    private final MetaWebhookDomainChangeProcessor domainChangeProcessor;

    @Override
    public boolean supports(MetaWebhookEventEntity event) {
        return !extractChanges(event).isEmpty();
    }

    @Override
    public void handle(MetaWebhookEventEntity event) {
        extractChanges(event).forEach(change -> {
            if (!repository.existsByWebhookEventIdAndEntryIdAndChangeFieldAndChangePayloadSha256(
                    event.getId(),
                    change.entryId(),
                    change.field(),
                    change.payloadSha256()
            )) {
                repository.save(MetaWebhookChangeEntity.received(
                        event.getId(),
                        event.getObjectType(),
                        change.entryId(),
                        change.field(),
                        change.payloadSha256(),
                        change.payload(),
                        change.eventTime()
                ));
            }
            domainChangeProcessor.apply(change.entryId(), change.field(), change.payload());
        });
    }

    private List<WebhookChange> extractChanges(MetaWebhookEventEntity event) {
        try {
            JsonNode root = objectMapper.readTree(event.getEventPayload());
            JsonNode entries = root.path("entry");
            if (!entries.isArray()) {
                return List.of();
            }
            List<WebhookChange> changes = new ArrayList<>();
            for (JsonNode entry : entries) {
                JsonNode entryChanges = entry.path("changes");
                if (!entryChanges.isArray()) {
                    continue;
                }
                String entryId = textOrDefault(entry.path("id"), "unknown");
                Instant eventTime = eventTime(entry.path("time"));
                for (JsonNode change : entryChanges) {
                    String field = textOrDefault(change.path("field"), "unknown");
                    String payload = objectMapper.writeValueAsString(change.path("value"));
                    changes.add(new WebhookChange(entryId, field, sha256Hex(payload), payload, eventTime));
                }
            }
            return changes;
        } catch (Exception exception) {
            throw new IllegalArgumentException("Cannot parse Meta webhook changes", exception);
        }
    }

    private static Instant eventTime(JsonNode value) {
        if (!value.isNumber()) {
            return null;
        }
        long epochSeconds = value.asLong();
        return epochSeconds > 0 ? Instant.ofEpochSecond(epochSeconds) : null;
    }

    private static String textOrDefault(JsonNode value, String defaultValue) {
        if (value == null || value.isMissingNode() || value.isNull() || value.asText().isBlank()) {
            return defaultValue;
        }
        return value.asText();
    }

    private static String sha256Hex(String value) {
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256")
                    .digest(value.getBytes(StandardCharsets.UTF_8));
            StringBuilder builder = new StringBuilder();
            for (byte b : digest) {
                builder.append(String.format("%02x", b));
            }
            return builder.toString();
        } catch (NoSuchAlgorithmException exception) {
            throw new IllegalStateException("Cannot hash Meta webhook change payload", exception);
        }
    }

    private record WebhookChange(String entryId, String field, String payloadSha256, String payload, Instant eventTime) {
    }
}
