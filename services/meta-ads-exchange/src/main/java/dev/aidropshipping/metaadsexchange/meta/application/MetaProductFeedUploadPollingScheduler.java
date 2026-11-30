package dev.aidropshipping.metaadsexchange.meta.application;

import lombok.RequiredArgsConstructor;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.data.domain.PageRequest;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaProductFeedEntity;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaProductFeedUploadRepository;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.List;

@Component
@RequiredArgsConstructor
@ConditionalOnProperty(prefix = "app.meta.feed-upload-polling", name = "enabled", havingValue = "true", matchIfMissing = true)
class MetaProductFeedUploadPollingScheduler {

    private static final Logger log = LoggerFactory.getLogger(MetaProductFeedUploadPollingScheduler.class);

    private final MetaProductFeedUploadRepository uploadRepository;
    private final MetaCatalogService catalogService;
    private final Clock clock;

    @Value("${app.meta.feed-upload-polling.batch-size:25}")
    private int batchSize;

    @Value("${app.meta.feed-upload-polling.stale-after:PT1H}")
    private Duration staleAfter;

    @Scheduled(fixedDelayString = "${app.meta.feed-upload-polling.delay-ms:300000}")
    void pollDueFeedUploads() {
        Instant pollBefore = clock.instant().minus(staleAfter);
        List<MetaProductFeedEntity> dueFeeds = uploadRepository.findFeedsDueForUploadPolling(
                pollBefore,
                PageRequest.of(0, batchSize)
        );
        for (MetaProductFeedEntity feed : dueFeeds) {
            try {
                catalogService.pollProductFeedUploads(
                        feed.getMetaAccountId(),
                        feed.getOwnerUserId(),
                        feed.getCatalogId(),
                        feed.getId()
                );
            } catch (RuntimeException exception) {
                log.warn("Meta product feed upload polling failed for local feed {} / Meta feed {}",
                        feed.getId(), feed.getMetaProductFeedId(), exception);
            }
        }
        if (!dueFeeds.isEmpty()) {
            log.info("Scheduled Meta product feed upload polling processed {} feed(s)", dueFeeds.size());
        }
    }
}
