package dev.aidropshipping.metaadsexchange.automation.application;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import dev.aidropshipping.metaadsexchange.automation.persistence.*;
import java.time.Clock;
import java.time.Duration;

@Component
@RequiredArgsConstructor
@Slf4j
@ConditionalOnProperty(name="app.automation.execution-recovery.enabled", havingValue="true", matchIfMissing=true)
public class AutomationExecutionRecoveryScheduler {
    private final AutomationActionExecutionRepository executions;
    private final AutomationExecutionRecoveryService recovery;
    private final Clock clock;

    @Scheduled(fixedDelayString="${app.automation.execution-recovery.interval:PT5M}", initialDelayString="${app.automation.execution-recovery.initial-delay:PT1M}")
    public void recoverStaleExecutions() {
        for (var row : executions.findTop100ByStatusAndUpdatedAtBeforeOrderByUpdatedAtAsc(
                AutomationActionExecutionStatus.EXECUTING, clock.instant().minus(Duration.ofMinutes(15)))) {
            try { recovery.recover(row.getMetaAccountId(),row.getOwnerUserId(),row.getRecommendationId(),null); }
            catch (RuntimeException failure) { log.warn("Unable to inspect stale automation execution {}",row.getId()); }
        }
    }
}
