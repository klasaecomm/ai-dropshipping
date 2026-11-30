package dev.aidropshipping.metaadsexchange.outbox.application;

import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import dev.aidropshipping.metaadsexchange.outbox.persistence.OutboxEventEntity;
import dev.aidropshipping.metaadsexchange.outbox.persistence.OutboxEventRepository;
import dev.aidropshipping.metaadsexchange.outbox.persistence.OutboxEventStatus;

import java.time.Duration;
import java.time.Instant;
import java.util.List;

@Service
@RequiredArgsConstructor
public class OutboxRouteBatchProcessor {

    private static final int MAX_ATTEMPTS = 10;

    private final OutboxEventRepository repository;
    private final OutboxPublisher publisher;

    @Transactional
    public int routeBatch() {
        List<OutboxEventEntity> events = repository.findTop50ByStatusAndNextAttemptAtLessThanEqualOrderByCreatedAtAsc(
                OutboxEventStatus.PENDING,
                Instant.now()
        );

        int routed = 0;
        for (OutboxEventEntity event : events) {
            route(event);
            routed++;
        }
        return routed;
    }

    private void route(OutboxEventEntity event) {
        event.markProcessing();
        try {
            publisher.publish(event);
            event.markPublished();
        } catch (Exception exception) {
            if (event.getAttempts() + 1 >= MAX_ATTEMPTS) {
                event.markFailed("Max attempts reached: " + exception.getMessage(), Instant.now().plus(Duration.ofDays(3650)));
            } else {
                event.markFailed(exception.getMessage(), nextAttempt(event));
                event.retry();
            }
        }
    }

    private static Instant nextAttempt(OutboxEventEntity event) {
        long delaySeconds = Math.min(300, (long) Math.pow(2, event.getAttempts()));
        return Instant.now().plusSeconds(delaySeconds);
    }
}
