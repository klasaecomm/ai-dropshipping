package dev.aidropshipping.metaadsexchange.meta.application;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import lombok.RequiredArgsConstructor;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.data.domain.PageRequest;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAccountEntity;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaConversionEventSourceChannel;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaConversionEventSourceType;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaConversionsEventEntity;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaConversionsEventRepository;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaOperationStatus;
import dev.aidropshipping.metaadsexchange.web.dto.MetaConversionEventRequest;
import dev.aidropshipping.metaadsexchange.web.dto.MetaConversionBatchRequest;
import dev.aidropshipping.metaadsexchange.web.dto.MetaConversionDeduplicationReportResponse;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Collectors;

@Service
@RequiredArgsConstructor
public class MetaConversionsApiService {

    private static final Set<String> ALLOWED_ACTION_SOURCES = Set.of(
            "email",
            "website",
            "app",
            "phone_call",
            "chat",
            "physical_store",
            "system_generated",
            "business_messaging",
            "other"
    );
    private static final Duration MAX_EVENT_AGE = Duration.ofDays(7);
    private static final String LIMITED_DATA_USE = "LDU";

    private final MetaAccountService accountService;
    private final MetaTokenEncryptionService encryptionService;
    private final MetaConversionsEventRepository repository;
    private final MetaGraphApiClient graphApiClient;
    private final ObjectMapper objectMapper;
    private final Clock clock;

    @Value("${app.meta.conversions-retry.initial-delay:PT1M}")
    private Duration retryInitialDelay = Duration.ofMinutes(1);

    @Value("${app.meta.conversions-retry.max-delay:PT15M}")
    private Duration retryMaxDelay = Duration.ofMinutes(15);

    @Value("${app.meta.conversions-retry.max-attempts:3}")
    private int retryMaxAttempts = 3;

    @Transactional
    public MetaConversionsEventEntity send(UUID accountId, String ownerUserId, MetaConversionEventRequest request) {
        return send(accountId, ownerUserId, request, MetaConversionEventSourceType.PIXEL, null);
    }

    @Transactional
    public MetaConversionsEventEntity sendOffline(UUID accountId, String ownerUserId, MetaConversionEventRequest request) {
        return send(accountId, ownerUserId, request, MetaConversionEventSourceType.OFFLINE_DATASET, "physical_store");
    }

    private MetaConversionsEventEntity send(UUID accountId, String ownerUserId, MetaConversionEventRequest request,
                                            MetaConversionEventSourceType sourceType, String defaultActionSource) {
        if (request == null) {
            throw new IllegalArgumentException("request is required");
        }
        MetaAccountEntity account = accountService.getForRemoteCall(accountId, ownerUserId);
        String sourceId = sourceId(account, request, sourceType);
        String eventName = requireText(request.eventName(), "eventName");
        String eventId = trimToNull(request.eventId());
        MetaConversionEventSourceChannel sourceChannel = sourceChannel(request.eventSourceChannel(), sourceType);
        if (eventId != null) {
            return repository.findFirstByOwnerUserIdAndMetaAccountIdAndPixelIdAndEventSourceTypeAndEventNameAndEventIdAndStatusOrderByCreatedAtDesc(
                    ownerUserId,
                    accountId,
                    sourceId,
                    sourceType,
                    eventName,
                    eventId,
                    MetaOperationStatus.SENT
            ).orElseGet(() -> sendNewEvent(account, accountId, ownerUserId, request, sourceId, sourceType,
                    sourceChannel, defaultActionSource, eventName, eventId));
        }
        return sendNewEvent(account, accountId, ownerUserId, request, sourceId, sourceType, sourceChannel,
                defaultActionSource, eventName, null);
    }

    private MetaConversionsEventEntity sendNewEvent(MetaAccountEntity account, UUID accountId, String ownerUserId,
                                                    MetaConversionEventRequest request, String sourceId,
                                                    MetaConversionEventSourceType sourceType,
                                                    MetaConversionEventSourceChannel sourceChannel,
                                                    String defaultActionSource, String eventName, String eventId) {
        Map<String, Object> payload = payload(request, eventName, eventId, defaultActionSource);
        MetaConversionsEventEntity event = repository.save(MetaConversionsEventEntity.pending(
                ownerUserId,
                accountId,
                sourceId,
                sourceType,
                sourceChannel,
                eventName,
                eventId,
                toJson(payload)
        ));
        try {
            String response = graphApiClient.post(
                    account,
                    "conversions.event.send",
                    "/" + sourceId + "/events",
                    encryptionService.decrypt(account.getEncryptedAccessToken()),
                    payload
            );
            event.sent(response);
        } catch (RuntimeException exception) {
            event.failed(exception.getMessage());
            scheduleRetryIfEligible(event, exception);
        }
        return repository.save(event);
    }

    @Transactional
    public List<MetaConversionsEventEntity> sendBatch(
            UUID accountId,
            String ownerUserId,
            MetaConversionBatchRequest request
    ) {
        return sendBatch(accountId, ownerUserId, request, MetaConversionEventSourceType.PIXEL, null);
    }

    @Transactional
    public List<MetaConversionsEventEntity> sendOfflineBatch(
            UUID accountId,
            String ownerUserId,
            MetaConversionBatchRequest request
    ) {
        return sendBatch(accountId, ownerUserId, request, MetaConversionEventSourceType.OFFLINE_DATASET, "physical_store");
    }

    private List<MetaConversionsEventEntity> sendBatch(
            UUID accountId,
            String ownerUserId,
            MetaConversionBatchRequest request,
            MetaConversionEventSourceType sourceType,
            String defaultActionSource
    ) {
        if (request == null) {
            throw new IllegalArgumentException("request is required");
        }
        if (request.events() == null || request.events().isEmpty()) {
            throw new IllegalArgumentException("events are required");
        }
        if (request.events().size() > 1000) {
            throw new IllegalArgumentException("events batch cannot exceed 1000 items");
        }
        MetaAccountEntity account = accountService.getForRemoteCall(accountId, ownerUserId);
        String sourceId = batchSourceId(account, request, sourceType);
        MetaConversionEventSourceChannel defaultChannel = sourceChannel(request.eventSourceChannel(), sourceType);

        List<MetaConversionsEventEntity> auditEvents = new ArrayList<>();
        List<Map<String, Object>> data = new ArrayList<>();
        for (MetaConversionEventRequest eventRequest : request.events()) {
            requireCompatibleBatchSource(sourceId, eventRequest, sourceType);
            String eventName = requireText(eventRequest.eventName(), "eventName");
            String eventId = trimToNull(eventRequest.eventId());
            MetaConversionEventSourceChannel sourceChannel = sourceChannel(eventRequest.eventSourceChannel(), defaultChannel);
            if (eventId != null) {
                Optional<MetaConversionsEventEntity> existingSent = repository
                        .findFirstByOwnerUserIdAndMetaAccountIdAndPixelIdAndEventSourceTypeAndEventNameAndEventIdAndStatusOrderByCreatedAtDesc(
                                ownerUserId,
                                accountId,
                                sourceId,
                                sourceType,
                                eventName,
                                eventId,
                                MetaOperationStatus.SENT
                        );
                if (existingSent.isPresent()) {
                    auditEvents.add(existingSent.get());
                    continue;
                }
            }
            Map<String, Object> event = eventPayload(eventRequest, eventName, eventId, defaultActionSource);
            Map<String, Object> singlePayload = payload(event, eventRequest.testEventCode());
            MetaConversionsEventEntity auditEvent = repository.save(MetaConversionsEventEntity.pending(
                    ownerUserId,
                    accountId,
                    sourceId,
                    sourceType,
                    sourceChannel,
                    eventName,
                    eventId,
                    toJson(singlePayload)
            ));
            auditEvents.add(auditEvent);
            data.add(event);
        }

        if (data.isEmpty()) {
            return auditEvents;
        }

        Map<String, Object> batchPayload = new LinkedHashMap<>();
        batchPayload.put("data", data);
        putIfText(batchPayload, "test_event_code", request.testEventCode());
        try {
            String response = graphApiClient.post(
                    account,
                    "conversions.batch.send",
                    "/" + sourceId + "/events",
                    encryptionService.decrypt(account.getEncryptedAccessToken()),
                    batchPayload
            );
            auditEvents.stream()
                    .filter(event -> event.getStatus() == MetaOperationStatus.PENDING)
                    .forEach(event -> event.sent(response));
        } catch (RuntimeException exception) {
            auditEvents.stream()
                    .filter(event -> event.getStatus() == MetaOperationStatus.PENDING)
                    .forEach(event -> {
                        event.failed(exception.getMessage());
                        scheduleRetryIfEligible(event, exception);
                    });
        }
        auditEvents.forEach(repository::save);
        return auditEvents;
    }

    @Transactional(readOnly = true)
    public MetaConversionDeduplicationReportResponse deduplicationReport(
            UUID accountId,
            String ownerUserId,
            Instant from,
            Instant to
    ) {
        Instant effectiveTo = to == null ? clock.instant() : to;
        Instant effectiveFrom = from == null ? effectiveTo.minus(Duration.ofDays(1)) : from;
        if (!effectiveFrom.isBefore(effectiveTo)) {
            throw new IllegalArgumentException("from must be before to");
        }
        accountService.getForRemoteCall(accountId, ownerUserId);
        List<MetaConversionsEventEntity> events = repository
                .findAllByOwnerUserIdAndMetaAccountIdAndCreatedAtBetweenAndEventIdIsNotNull(
                        ownerUserId,
                        accountId,
                        effectiveFrom,
                        effectiveTo
                );
        Map<ConversionDedupKey, List<MetaConversionsEventEntity>> grouped = events.stream()
                .filter(event -> hasText(event.getEventId()))
                .collect(Collectors.groupingBy(event -> new ConversionDedupKey(
                        event.getPixelId(),
                        event.getEventName(),
                        event.getEventId()
                )));
        List<MetaConversionDeduplicationReportResponse.DeduplicationEventGroup> groups = grouped.entrySet().stream()
                .map(entry -> toDeduplicationGroup(entry.getKey(), entry.getValue()))
                .sorted((first, second) -> Long.compare(second.totalEvents(), first.totalEvents()))
                .toList();
        long duplicatedEventIds = groups.stream()
                .filter(group -> group.totalEvents() > 1)
                .count();
        long browserServerMatched = groups.stream()
                .filter(MetaConversionDeduplicationReportResponse.DeduplicationEventGroup::browserServerMatched)
                .count();
        return new MetaConversionDeduplicationReportResponse(
                accountId,
                effectiveFrom,
                effectiveTo,
                events.size(),
                grouped.size(),
                duplicatedEventIds,
                browserServerMatched,
                groups
        );
    }

    @Transactional
    public int retryDueEvents(int maxAttempts, int batchSize) {
        Instant now = clock.instant();
        List<MetaConversionsEventEntity> dueEvents = repository.findDueRetries(
                now,
                maxAttempts,
                PageRequest.of(0, Math.max(1, batchSize))
        );
        int retried = 0;
        for (MetaConversionsEventEntity event : dueEvents) {
            retryEvent(event, now);
            retried++;
        }
        return retried;
    }

    private void retryEvent(MetaConversionsEventEntity event, Instant now) {
        MetaAccountEntity account = accountService.getForRemoteCall(event.getMetaAccountId(), event.getOwnerUserId());
        Map<String, Object> payload = fromJsonMap(event.getRequestPayload());
        event.markRetryAttempt(now);
        try {
            String response = graphApiClient.post(
                    account,
                    "conversions.retry.send",
                    "/" + event.getPixelId() + "/events",
                    encryptionService.decrypt(account.getEncryptedAccessToken()),
                    payload
            );
            event.sent(response);
        } catch (RuntimeException exception) {
            event.failed(exception.getMessage());
            scheduleRetryIfEligible(event, exception);
        }
        repository.save(event);
    }

    private static MetaConversionDeduplicationReportResponse.DeduplicationEventGroup toDeduplicationGroup(
            ConversionDedupKey key,
            List<MetaConversionsEventEntity> events
    ) {
        Map<String, Long> channelCounts = events.stream()
                .collect(Collectors.groupingBy(
                        event -> event.getEventSourceChannel().name(),
                        Collectors.counting()
                ));
        Map<String, Long> statusCounts = events.stream()
                .collect(Collectors.groupingBy(
                        event -> event.getStatus().name(),
                        Collectors.counting()
                ));
        boolean browserServerMatched = channelCounts.containsKey(MetaConversionEventSourceChannel.BROWSER.name())
                && channelCounts.containsKey(MetaConversionEventSourceChannel.SERVER.name());
        return new MetaConversionDeduplicationReportResponse.DeduplicationEventGroup(
                key.sourceId(),
                key.eventName(),
                key.eventId(),
                events.size(),
                channelCounts,
                statusCounts,
                browserServerMatched
        );
    }

    private Map<String, Object> payload(MetaConversionEventRequest request, String eventName, String eventId,
                                        String defaultActionSource) {
        return payload(eventPayload(request, eventName, eventId, defaultActionSource), request.testEventCode());
    }

    private Map<String, Object> eventPayload(MetaConversionEventRequest request, String eventName, String eventId,
                                             String defaultActionSource) {
        Map<String, Object> event = new LinkedHashMap<>();
        String actionSource = actionSource(request.actionSource(), defaultActionSource);
        validateEventSourceUrl(request.eventSourceUrl(), actionSource);

        event.put("event_name", eventName);
        event.put("event_time", eventTime(request.eventTime()));
        event.put("action_source", actionSource);
        putIfText(event, "event_id", eventId);
        putIfText(event, "event_source_url", request.eventSourceUrl());
        putDataProcessingOptions(event, request);

        Map<String, Object> userData = new LinkedHashMap<>();
        putIfText(userData, "em", MetaUserDataHasher.email(request.email()));
        putIfText(userData, "ph", MetaUserDataHasher.phone(request.phone()));
        putIfText(userData, "external_id", MetaUserDataHasher.externalId(request.externalId()));
        putIfText(userData, "client_ip_address", request.clientIpAddress());
        putIfText(userData, "client_user_agent", request.clientUserAgent());
        // Meta browser/click identifiers (_fbp/_fbc) are sent as-is, never hashed.
        putIfText(userData, "fbp", request.fbp());
        putIfText(userData, "fbc", request.fbc());
        if (userData.isEmpty()) {
            throw new IllegalArgumentException("userData is required for Conversions API events");
        }
        event.put("user_data", userData);

        Map<String, Object> customData = new LinkedHashMap<>();
        if (request.customData() != null) {
            customData.putAll(request.customData());
        }
        if (request.value() != null) {
            customData.put("value", request.value());
        }
        putIfText(customData, "currency", request.currency());
        putIfText(customData, "order_id", request.orderId());
        if (!customData.isEmpty()) {
            event.put("custom_data", customData);
        }
        return event;
    }

    private Map<String, Object> payload(Map<String, Object> event, String testEventCode) {
        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("data", List.of(event));
        putIfText(payload, "test_event_code", testEventCode);
        return payload;
    }

    private void scheduleRetryIfEligible(MetaConversionsEventEntity event, RuntimeException exception) {
        if (event.getRetryAttempts() >= retryMaxAttempts) {
            return;
        }
        Duration delay = retryDelay(event.getRetryAttempts());
        event.scheduleRetry(
                clock.instant().plus(delay),
                "Scheduled retry after " + delay + " because " + exception.getClass().getSimpleName()
        );
    }

    private Duration retryDelay(int attempts) {
        long multiplier = 1L << Math.min(Math.max(attempts, 0), 10);
        Duration delay = retryInitialDelay.multipliedBy(multiplier);
        return delay.compareTo(retryMaxDelay) > 0 ? retryMaxDelay : delay;
    }

    private Map<String, Object> fromJsonMap(String value) {
        try {
            return objectMapper.readValue(value, new TypeReference<>() {
            });
        } catch (JsonProcessingException exception) {
            throw new IllegalArgumentException("Cannot deserialize Conversions API payload", exception);
        }
    }

    private String toJson(Object value) {
        try {
            return objectMapper.writeValueAsString(value);
        } catch (JsonProcessingException exception) {
            return "{}";
        }
    }

    private static void putIfText(Map<String, Object> target, String key, String value) {
        if (hasText(value)) {
            target.put(key, value);
        }
    }

    private static String requireText(String value, String fieldName) {
        if (!hasText(value)) {
            throw new IllegalArgumentException(fieldName + " is required");
        }
        return value;
    }

    private static boolean hasText(String value) {
        return value != null && !value.isBlank();
    }

    private static String trimToNull(String value) {
        if (!hasText(value)) {
            return null;
        }
        return value.trim();
    }

    private static void requireCompatibleBatchSource(String batchSourceId, MetaConversionEventRequest event,
                                                     MetaConversionEventSourceType sourceType) {
        String eventSourceId = sourceType == MetaConversionEventSourceType.OFFLINE_DATASET
                ? event.datasetId()
                : event.pixelId();
        if (hasText(eventSourceId) && !batchSourceId.equals(eventSourceId.trim())) {
            throw new IllegalArgumentException("All batch events must use the same conversion source id");
        }
    }

    private long eventTime(Long value) {
        if (value == null) {
            throw new IllegalArgumentException("eventTime is required");
        }
        if (value <= 0) {
            throw new IllegalArgumentException("eventTime must be a positive Unix timestamp in seconds");
        }
        long oldestAccepted = clock.instant().minus(MAX_EVENT_AGE).getEpochSecond();
        if (value < oldestAccepted) {
            throw new IllegalArgumentException("eventTime cannot be older than 7 days");
        }
        return value;
    }

    private static String actionSource(String value, String defaultValue) {
        String defaultActionSource = hasText(defaultValue) ? defaultValue : "website";
        String actionSource = hasText(value) ? value.trim().toLowerCase(Locale.ROOT) : defaultActionSource;
        if (!ALLOWED_ACTION_SOURCES.contains(actionSource)) {
            throw new IllegalArgumentException("actionSource must be one of: " + String.join(", ", ALLOWED_ACTION_SOURCES));
        }
        return actionSource;
    }

    private static String sourceId(MetaAccountEntity account, MetaConversionEventRequest request,
                                   MetaConversionEventSourceType sourceType) {
        if (sourceType == MetaConversionEventSourceType.OFFLINE_DATASET) {
            return requireText(request.datasetId(), "datasetId");
        }
        String pixelId = hasText(request.pixelId()) ? request.pixelId() : account.getPixelId();
        if (!hasText(pixelId)) {
            throw new IllegalArgumentException("pixelId is required");
        }
        return pixelId.trim();
    }

    private static String batchSourceId(MetaAccountEntity account, MetaConversionBatchRequest request,
                                        MetaConversionEventSourceType sourceType) {
        if (sourceType == MetaConversionEventSourceType.OFFLINE_DATASET) {
            return requireText(request.datasetId(), "datasetId");
        }
        String pixelId = hasText(request.pixelId()) ? request.pixelId() : account.getPixelId();
        if (!hasText(pixelId)) {
            throw new IllegalArgumentException("pixelId is required");
        }
        return pixelId.trim();
    }

    private static MetaConversionEventSourceChannel sourceChannel(String value,
                                                                  MetaConversionEventSourceType sourceType) {
        MetaConversionEventSourceChannel defaultChannel = sourceType == MetaConversionEventSourceType.OFFLINE_DATASET
                ? MetaConversionEventSourceChannel.OFFLINE
                : MetaConversionEventSourceChannel.SERVER;
        return sourceChannel(value, defaultChannel);
    }

    private static MetaConversionEventSourceChannel sourceChannel(String value,
                                                                  MetaConversionEventSourceChannel defaultChannel) {
        if (!hasText(value)) {
            return defaultChannel;
        }
        try {
            return MetaConversionEventSourceChannel.valueOf(value.trim().toUpperCase(Locale.ROOT));
        } catch (IllegalArgumentException exception) {
            throw new IllegalArgumentException("eventSourceChannel must be one of: SERVER, BROWSER, OFFLINE");
        }
    }

    private static void validateEventSourceUrl(String eventSourceUrl, String actionSource) {
        if ("website".equals(actionSource) && !hasText(eventSourceUrl)) {
            throw new IllegalArgumentException("eventSourceUrl is required when actionSource is website");
        }
    }

    private static void putDataProcessingOptions(Map<String, Object> event, MetaConversionEventRequest request) {
        if (request.dataProcessingOptions() == null) {
            if (request.dataProcessingOptionsCountry() != null || request.dataProcessingOptionsState() != null) {
                throw new IllegalArgumentException("dataProcessingOptionsCountry/state require dataProcessingOptions=LDU");
            }
            return;
        }

        List<String> options = request.dataProcessingOptions().stream()
                .map(option -> requireText(option, "dataProcessingOptions"))
                .map(option -> option.trim().toUpperCase(Locale.ROOT))
                .toList();
        if (options.stream().anyMatch(option -> !LIMITED_DATA_USE.equals(option))) {
            throw new IllegalArgumentException("dataProcessingOptions supports only LDU");
        }
        event.put("data_processing_options", options);

        if (options.contains(LIMITED_DATA_USE)) {
            event.put("data_processing_options_country", validateLduCountry(request.dataProcessingOptionsCountry()));
            event.put("data_processing_options_state", validateLduState(request.dataProcessingOptionsState()));
            return;
        }

        if (request.dataProcessingOptionsCountry() != null || request.dataProcessingOptionsState() != null) {
            throw new IllegalArgumentException("dataProcessingOptionsCountry/state require dataProcessingOptions=LDU");
        }
    }

    private static int validateLduCountry(Integer value) {
        if (value == null) {
            throw new IllegalArgumentException("dataProcessingOptionsCountry is required when dataProcessingOptions contains LDU");
        }
        if (value != 0 && value != 1) {
            throw new IllegalArgumentException("dataProcessingOptionsCountry must be 0 or 1");
        }
        return value;
    }

    private static int validateLduState(Integer value) {
        if (value == null) {
            throw new IllegalArgumentException("dataProcessingOptionsState is required when dataProcessingOptions contains LDU");
        }
        if (value != 0 && value != 1000) {
            throw new IllegalArgumentException("dataProcessingOptionsState must be 0 or 1000");
        }
        return value;
    }

    private record ConversionDedupKey(String sourceId, String eventName, String eventId) {
    }
}
