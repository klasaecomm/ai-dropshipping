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
@ConditionalOnProperty(prefix = "app.meta.conversions-retry", name = "enabled", havingValue = "true", matchIfMissing = true)
class MetaConversionsRetryScheduler {

    private static final Logger LOGGER = LoggerFactory.getLogger(MetaConversionsRetryScheduler.class);

    private final MetaConversionsApiService conversionsApiService;

    @Value("${app.meta.conversions-retry.max-attempts:3}")
    private int maxAttempts;

    @Value("${app.meta.conversions-retry.batch-size:50}")
    private int batchSize;

    @Scheduled(fixedDelayString = "${app.meta.conversions-retry.delay-ms:60000}")
    void retryDueEvents() {
        try {
            int retried = conversionsApiService.retryDueEvents(maxAttempts, batchSize);
            if (retried > 0) {
                LOGGER.info("Retried {} Meta Conversions API event(s)", retried);
            }
        } catch (RuntimeException exception) {
            LOGGER.warn("Meta Conversions API retry scheduling failed", exception);
        }
    }
}
