package dev.aidropshipping.metaadsexchange.meta.application;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

import java.time.Duration;

@Component
class MetaAdsCommandRecoveryScheduler {

    private static final Logger log = LoggerFactory.getLogger(MetaAdsCommandRecoveryScheduler.class);

    private final MetaAdsCommandExecutionService executionService;
    private final Duration processingTimeout;

    MetaAdsCommandRecoveryScheduler(
            MetaAdsCommandExecutionService executionService,
            @Value("${app.meta.command-processing-timeout:PT15M}") Duration processingTimeout
    ) {
        this.executionService = executionService;
        this.processingTimeout = processingTimeout;
    }

    @Scheduled(fixedDelayString = "${app.meta.command-recovery-delay-ms:60000}")
    void recoverTimedOutProcessingCommands() {
        int recovered = executionService.markTimedOutProcessingAsFailed(processingTimeout);
        if (recovered > 0) {
            log.warn("Marked {} timed out Meta ads command execution(s) as FAILED", recovered);
        }
    }
}
