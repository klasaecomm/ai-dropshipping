package dev.aidropshipping.metaadsexchange.outbox.application;

import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import dev.aidropshipping.metaadsexchange.outbox.persistence.OutboxEventEntity;
import dev.aidropshipping.metaadsexchange.outbox.persistence.OutboxEventRepository;

@Service
@RequiredArgsConstructor
public class TransactionalOutboxService {

    private final OutboxEventRepository repository;

    public OutboxEventEntity enqueue(
            String aggregateType,
            String aggregateId,
            String ownerUserId,
            String eventType,
            String payload
    ) {
        return repository.save(OutboxEventEntity.create(aggregateType, aggregateId, ownerUserId, eventType, payload));
    }
}
