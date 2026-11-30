package dev.aidropshipping.metaadsexchange.meta.application;

import lombok.RequiredArgsConstructor;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

@Component
@RequiredArgsConstructor
@ConditionalOnProperty(prefix = "app.meta.webhook-processing", name = "enabled", havingValue = "true", matchIfMissing = true)
class MetaWebhookProcessingScheduler {

    private static final Logger log = LoggerFactory.getLogger(MetaWebhookProcessingScheduler.class);

    private final MetaWebhookProcessingService processingService;

    @Value("${app.meta.webhook-processing.max-attempts:3}")
    private int maxAttempts;

    @Value("${app.meta.webhook-processing.batch-size:50}")
    private int batchSize;

    @Scheduled(fixedDelayString = "${app.meta.webhook-processing.delay-ms:60000}")
    void processDueWebhookEvents() {
        try {
            int processed = processingService.processDueEvents(maxAttempts, batchSize);
            if (processed > 0) {
                log.info("Processed {} Meta webhook event(s)", processed);
            }
        } catch (RuntimeException exception) {
            log.warn("Meta webhook processing scheduler failed", exception);
        }
    }
}
