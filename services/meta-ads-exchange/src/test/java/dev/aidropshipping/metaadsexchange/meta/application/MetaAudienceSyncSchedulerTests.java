package dev.aidropshipping.metaadsexchange.meta.application;

import org.junit.jupiter.api.Test;
import org.springframework.data.domain.Pageable;
import org.springframework.test.util.ReflectionTestUtils;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAudienceEntity;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAudienceRepository;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAudienceType;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.UUID;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class MetaAudienceSyncSchedulerTests {

    private static final UUID ACCOUNT_ID = UUID.fromString("27412a67-648b-4aaa-b12d-53d5a195810d");
    private static final Instant NOW = Instant.parse("2026-06-21T12:00:00Z");

    private final MetaAudienceRepository repository = mock(MetaAudienceRepository.class);
    private final MetaAudienceService service = mock(MetaAudienceService.class);
    private final MetaAudienceSyncScheduler scheduler = new MetaAudienceSyncScheduler(
            repository,
            service,
            Clock.fixed(NOW, ZoneOffset.UTC)
    );

    @Test
    void syncsDueAudiencesUsingConfiguredStaleWindow() {
        ReflectionTestUtils.setField(scheduler, "batchSize", 25);
        ReflectionTestUtils.setField(scheduler, "staleAfter", Duration.ofHours(2));
        MetaAudienceEntity first = audience("audience-1");
        MetaAudienceEntity second = audience("audience-2");
        when(repository.findDueForSync(eq(NOW.minus(Duration.ofHours(2))), any(Pageable.class)))
                .thenReturn(List.of(first, second));

        scheduler.syncDueAudiences();

        verify(service).sync(ACCOUNT_ID, "user-1", "audience-1");
        verify(service).sync(ACCOUNT_ID, "user-1", "audience-2");
    }

    @Test
    void continuesWithRemainingAudiencesWhenOneSyncFails() {
        ReflectionTestUtils.setField(scheduler, "batchSize", 25);
        ReflectionTestUtils.setField(scheduler, "staleAfter", Duration.ofHours(2));
        MetaAudienceEntity first = audience("audience-1");
        MetaAudienceEntity second = audience("audience-2");
        when(repository.findDueForSync(eq(NOW.minus(Duration.ofHours(2))), any(Pageable.class)))
                .thenReturn(List.of(first, second));
        doThrow(new IllegalStateException("boom")).when(service).sync(ACCOUNT_ID, "user-1", "audience-1");

        scheduler.syncDueAudiences();

        verify(service).sync(ACCOUNT_ID, "user-1", "audience-1");
        verify(service).sync(ACCOUNT_ID, "user-1", "audience-2");
    }

    private static MetaAudienceEntity audience(String metaAudienceId) {
        MetaAudienceEntity audience = MetaAudienceEntity.pending(
                "user-1",
                ACCOUNT_ID,
                "Audience " + metaAudienceId,
                null,
                MetaAudienceType.CUSTOM,
                "CUSTOM",
                null,
                null,
                null,
                180,
                "{}"
        );
        audience.sent(metaAudienceId, "{\"id\":\"%s\"}".formatted(metaAudienceId));
        return audience;
    }
}
