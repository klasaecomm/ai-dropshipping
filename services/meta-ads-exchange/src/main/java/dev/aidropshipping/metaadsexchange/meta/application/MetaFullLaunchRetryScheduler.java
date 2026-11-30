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
@ConditionalOnProperty(prefix = "app.meta.full-launch-retry", name = "enabled", havingValue = "true", matchIfMissing = true)
class MetaFullLaunchRetryScheduler {

    private static final Logger LOGGER = LoggerFactory.getLogger(MetaFullLaunchRetryScheduler.class);

    private final MetaFullLaunchService fullLaunchService;

    @Value("${app.meta.full-launch-retry.max-attempts:3}")
    private int maxAttempts;

    @Value("${app.meta.full-launch-retry.batch-size:25}")
    private int batchSize;

    @Scheduled(fixedDelayString = "${app.meta.full-launch-retry.delay-ms:60000}")
    void enqueueDueRetries() {
        try {
            int enqueued = fullLaunchService.enqueueDueRetries(maxAttempts, batchSize);
            if (enqueued > 0) {
                LOGGER.info("Enqueued {} Meta full launch retry request(s)", enqueued);
            }
        } catch (RuntimeException exception) {
            LOGGER.warn("Meta full launch retry scheduling failed", exception);
        }
    }
}
