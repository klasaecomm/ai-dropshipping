package dev.aidropshipping.metaadsexchange.meta.application;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.List;

import lombok.RequiredArgsConstructor;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.data.domain.PageRequest;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAudienceEntity;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAudienceRepository;

@Component
@RequiredArgsConstructor
@ConditionalOnProperty(prefix = "app.meta.audience-sync", name = "enabled", havingValue = "true", matchIfMissing = true)
class MetaAudienceSyncScheduler {

    private static final Logger log = LoggerFactory.getLogger(MetaAudienceSyncScheduler.class);

    private final MetaAudienceRepository audienceRepository;
    private final MetaAudienceService audienceService;
    private final Clock clock;

    @Value("${app.meta.audience-sync.batch-size:50}")
    private int batchSize;

    @Value("${app.meta.audience-sync.stale-after:PT6H}")
    private Duration staleAfter;

    @Scheduled(fixedDelayString = "${app.meta.audience-sync.delay-ms:300000}")
    void syncDueAudiences() {
        Instant syncBefore = clock.instant().minus(staleAfter);
        List<MetaAudienceEntity> dueAudiences = audienceRepository.findDueForSync(
                syncBefore,
                PageRequest.of(0, batchSize)
        );
        for (MetaAudienceEntity audience : dueAudiences) {
            try {
                audienceService.sync(audience.getMetaAccountId(), audience.getOwnerUserId(), audience.getMetaAudienceId());
            } catch (RuntimeException exception) {
                log.warn("Meta audience sync failed for local audience {} / Meta audience {}",
                        audience.getId(), audience.getMetaAudienceId(), exception);
            }
        }
        if (!dueAudiences.isEmpty()) {
            log.info("Scheduled Meta audience sync processed {} audience(s)", dueAudiences.size());
        }
    }
}
