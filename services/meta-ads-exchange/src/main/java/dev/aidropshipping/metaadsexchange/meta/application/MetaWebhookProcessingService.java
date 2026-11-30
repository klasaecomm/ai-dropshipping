package dev.aidropshipping.metaadsexchange.meta.application;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.List;

import lombok.RequiredArgsConstructor;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.data.domain.PageRequest;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaWebhookEventEntity;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaWebhookEventRepository;

@Service
@RequiredArgsConstructor
public class MetaWebhookProcessingService {

    private final MetaWebhookEventRepository repository;
    private final List<MetaWebhookEventHandler> handlers;
    private final Clock clock;

    @Value("${app.meta.webhook-processing.initial-delay:PT1M}")
    private Duration retryInitialDelay = Duration.ofMinutes(1);

    @Value("${app.meta.webhook-processing.max-delay:PT15M}")
    private Duration retryMaxDelay = Duration.ofMinutes(15);

    @Transactional
    public int processDueEvents(int maxAttempts, int batchSize) {
        List<MetaWebhookEventEntity> dueEvents = repository.findDueForProcessing(
                clock.instant(),
                maxAttempts,
                PageRequest.of(0, batchSize)
        );
        dueEvents.forEach(event -> processEvent(event, maxAttempts));
        return dueEvents.size();
    }

    private void processEvent(MetaWebhookEventEntity event, int maxAttempts) {
        event.markProcessing();
        try {
            MetaWebhookEventHandler handler = handlers.stream()
                    .filter(candidate -> candidate.supports(event))
                    .findFirst()
                    .orElse(null);
            if (handler == null) {
                event.markSkipped(clock.instant(), "No Meta webhook handler registered for object type: " + event.getObjectType());
                return;
            }
            handler.handle(event);
            event.markProcessed(clock.instant());
        } catch (RuntimeException exception) {
            if (event.getProcessingAttempts() >= maxAttempts) {
                event.markDeadLetter(clock.instant(), exceptionMessage(exception));
                return;
            }
            event.scheduleProcessingRetry(clock.instant().plus(retryDelay(event.getProcessingAttempts())), exceptionMessage(exception));
        }
    }

    private Duration retryDelay(int attempts) {
        long multiplier = Math.max(1, 1L << Math.max(0, attempts - 1));
        Duration delay = retryInitialDelay.multipliedBy(multiplier);
        return delay.compareTo(retryMaxDelay) > 0 ? retryMaxDelay : delay;
    }

    private static String exceptionMessage(RuntimeException exception) {
        String message = exception.getMessage();
        return message == null ? exception.getClass().getSimpleName() : message;
    }
}
