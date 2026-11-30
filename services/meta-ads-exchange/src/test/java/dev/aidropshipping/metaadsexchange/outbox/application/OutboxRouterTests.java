package dev.aidropshipping.metaadsexchange.outbox.application;

import org.junit.jupiter.api.Test;
import dev.aidropshipping.metaadsexchange.outbox.persistence.OutboxEventEntity;
import dev.aidropshipping.metaadsexchange.outbox.persistence.OutboxEventRepository;
import dev.aidropshipping.metaadsexchange.outbox.persistence.OutboxEventStatus;

import java.time.Instant;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class OutboxRouterTests {

    private final OutboxEventRepository repository = mock(OutboxEventRepository.class);
    private final OutboxPublisher publisher = mock(OutboxPublisher.class);

    @Test
    void publishesPendingEventToRabbitMqAndMarksItPublished() {
        OutboxEventEntity event = OutboxEventEntity.create("Aggregate", "aggregate-1", "user-1", "TestEvent", "{}");
        when(repository.findTop50ByStatusAndNextAttemptAtLessThanEqualOrderByCreatedAtAsc(
                eq(OutboxEventStatus.PENDING),
                org.mockito.ArgumentMatchers.any(Instant.class)
        )).thenReturn(List.of(event));

        OutboxRouter router = new OutboxRouter(repository, publisher);
        int routed = router.routeBatch();

        assertThat(routed).isEqualTo(1);
        verify(publisher).publish(event);
        assertThat(event.getStatus()).isEqualTo(OutboxEventStatus.PUBLISHED);
    }
}
