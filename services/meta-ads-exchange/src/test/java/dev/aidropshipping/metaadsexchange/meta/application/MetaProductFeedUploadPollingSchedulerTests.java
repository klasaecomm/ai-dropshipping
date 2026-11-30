package dev.aidropshipping.metaadsexchange.meta.application;

import org.junit.jupiter.api.Test;
import org.springframework.data.domain.Pageable;
import org.springframework.test.util.ReflectionTestUtils;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaProductFeedEntity;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaProductFeedUploadRepository;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.UUID;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class MetaProductFeedUploadPollingSchedulerTests {

    private static final UUID ACCOUNT_ID = UUID.fromString("27412a67-648b-4aaa-b12d-53d5a195810d");
    private static final Instant NOW = Instant.parse("2026-06-21T12:00:00Z");

    private final MetaProductFeedUploadRepository uploadRepository = mock(MetaProductFeedUploadRepository.class);
    private final MetaCatalogService catalogService = mock(MetaCatalogService.class);
    private final MetaProductFeedUploadPollingScheduler scheduler = new MetaProductFeedUploadPollingScheduler(
            uploadRepository,
            catalogService,
            Clock.fixed(NOW, ZoneOffset.UTC)
    );

    @Test
    void pollsDueProductFeedsUsingConfiguredWindow() {
        ReflectionTestUtils.setField(scheduler, "batchSize", 10);
        ReflectionTestUtils.setField(scheduler, "staleAfter", Duration.ofHours(1));
        MetaProductFeedEntity feed = productFeed();
        when(uploadRepository.findFeedsDueForUploadPolling(eq(NOW.minus(Duration.ofHours(1))), any(Pageable.class)))
                .thenReturn(List.of(feed));

        scheduler.pollDueFeedUploads();

        verify(catalogService).pollProductFeedUploads(ACCOUNT_ID, "user-1", feed.getCatalogId(), feed.getId());
    }

    private static MetaProductFeedEntity productFeed() {
        MetaProductFeedEntity feed = MetaProductFeedEntity.pending(
                "user-1",
                ACCOUNT_ID,
                UUID.randomUUID(),
                "catalog-1",
                "Daily feed",
                "https://example.com/feed.csv",
                null,
                "{}"
        );
        feed.sent("feed-1", "{\"id\":\"feed-1\"}");
        return feed;
    }
}
