package dev.aidropshipping.metaadsexchange.outbox.application;

import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import dev.aidropshipping.metaadsexchange.outbox.persistence.OutboxEventRepository;

@Service
public class OutboxRouter {

    private final OutboxRouteBatchProcessor batchProcessor;

    @Autowired
    public OutboxRouter(OutboxRouteBatchProcessor batchProcessor) {
        this.batchProcessor = batchProcessor;
    }

    OutboxRouter(OutboxEventRepository repository, OutboxPublisher publisher) {
        this(new OutboxRouteBatchProcessor(repository, publisher));
    }

    @Scheduled(fixedDelayString = "${app.outbox.router-delay-ms:5000}")
    public void routePendingEvents() {
        batchProcessor.routeBatch();
    }

    public int routeBatch() {
        return batchProcessor.routeBatch();
    }
}
