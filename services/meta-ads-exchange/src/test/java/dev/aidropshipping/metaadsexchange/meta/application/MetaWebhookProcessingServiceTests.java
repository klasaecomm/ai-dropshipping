package dev.aidropshipping.metaadsexchange.meta.application;

import org.junit.jupiter.api.Test;
import org.springframework.data.domain.Pageable;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaOperationStatus;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaWebhookEventEntity;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaWebhookEventRepository;

import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class MetaWebhookProcessingServiceTests {

    private final MetaWebhookEventRepository repository = mock(MetaWebhookEventRepository.class);
    private final MetaWebhookEventHandler handler = mock(MetaWebhookEventHandler.class);
    private final Clock clock = Clock.fixed(Instant.parse("2026-06-21T12:00:00Z"), ZoneOffset.UTC);
    private final MetaWebhookProcessingService service = new MetaWebhookProcessingService(repository, List.of(handler), clock);

    @Test
    void processesVerifiedWebhookEventWithSupportingHandler() {
        MetaWebhookEventEntity event = verifiedEvent();
        when(handler.supports(event)).thenReturn(true);
        when(repository.findDueForProcessing(eq(clock.instant()), eq(3), any(Pageable.class)))
                .thenReturn(List.of(event));

        int processed = service.processDueEvents(3, 50);

        assertThat(processed).isEqualTo(1);
        assertThat(event.getProcessingStatus()).isEqualTo(MetaOperationStatus.PROCESSED);
        assertThat(event.getProcessingAttempts()).isEqualTo(1);
        assertThat(event.getLastProcessedAt()).isEqualTo(clock.instant());
        assertThat(event.getNextProcessingAt()).isNull();
        verify(handler).handle(event);
    }

    @Test
    void schedulesRetryWhenHandlerFailsBeforeMaxAttempts() {
        MetaWebhookEventEntity event = verifiedEvent();
        when(handler.supports(event)).thenReturn(true);
        doThrow(new IllegalStateException("temporary failure")).when(handler).handle(event);
        when(repository.findDueForProcessing(eq(clock.instant()), eq(3), any(Pageable.class)))
                .thenReturn(List.of(event));

        int processed = service.processDueEvents(3, 50);

        assertThat(processed).isEqualTo(1);
        assertThat(event.getProcessingStatus()).isEqualTo(MetaOperationStatus.FAILED);
        assertThat(event.getProcessingAttempts()).isEqualTo(1);
        assertThat(event.getNextProcessingAt()).isAfter(clock.instant());
        assertThat(event.getProcessingError()).contains("temporary failure");
    }

    @Test
    void deadLettersWebhookEventWhenLastAttemptFails() {
        MetaWebhookEventEntity event = verifiedEvent();
        when(handler.supports(event)).thenReturn(true);
        doThrow(new IllegalStateException("permanent failure")).when(handler).handle(event);
        when(repository.findDueForProcessing(eq(clock.instant()), eq(1), any(Pageable.class)))
                .thenReturn(List.of(event));

        int processed = service.processDueEvents(1, 50);

        assertThat(processed).isEqualTo(1);
        assertThat(event.getProcessingStatus()).isEqualTo(MetaOperationStatus.DEAD_LETTER);
        assertThat(event.getProcessingAttempts()).isEqualTo(1);
        assertThat(event.getLastProcessedAt()).isEqualTo(clock.instant());
        assertThat(event.getNextProcessingAt()).isNull();
        assertThat(event.getProcessingError()).contains("permanent failure");
    }

    @Test
    void skipsWebhookEventWhenNoHandlerSupportsIt() {
        MetaWebhookEventEntity event = verifiedEvent();
        when(handler.supports(event)).thenReturn(false);
        when(repository.findDueForProcessing(eq(clock.instant()), eq(3), any(Pageable.class)))
                .thenReturn(List.of(event));

        service.processDueEvents(3, 50);

        assertThat(event.getProcessingStatus()).isEqualTo(MetaOperationStatus.SKIPPED);
        assertThat(event.getLastProcessedAt()).isEqualTo(clock.instant());
        assertThat(event.getProcessingError()).contains("No Meta webhook handler");
    }

    private static MetaWebhookEventEntity verifiedEvent() {
        return MetaWebhookEventEntity.received(
                "page",
                "{\"object\":\"page\",\"entry\":[]}",
                "payload-hash",
                "sha256=signature",
                MetaOperationStatus.VERIFIED
        );
    }
}
