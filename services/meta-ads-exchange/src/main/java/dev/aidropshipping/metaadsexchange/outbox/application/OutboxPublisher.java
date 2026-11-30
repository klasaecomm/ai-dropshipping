package dev.aidropshipping.metaadsexchange.outbox.application;

import dev.aidropshipping.metaadsexchange.outbox.persistence.OutboxEventEntity;

public interface OutboxPublisher {

    void publish(OutboxEventEntity event);
}
