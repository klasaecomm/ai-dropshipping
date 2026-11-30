package dev.aidropshipping.metaadsexchange.meta.application;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaOperationStatus;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaWebhookChangeEntity;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaWebhookChangeRepository;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaWebhookEventEntity;

import java.time.Instant;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class MetaWebhookChangeEventHandlerTests {

    private final MetaWebhookChangeRepository repository = mock(MetaWebhookChangeRepository.class);
    private final MetaWebhookDomainChangeProcessor domainChangeProcessor = mock(MetaWebhookDomainChangeProcessor.class);
    private final MetaWebhookChangeEventHandler handler = new MetaWebhookChangeEventHandler(
            new ObjectMapper(),
            repository,
            domainChangeProcessor
    );

    @Test
    void supportsWebhookPayloadsWithEntryChanges() {
        MetaWebhookEventEntity event = event("""
                {
                  "object": "page",
                  "entry": [
                    {
                      "id": "page-1",
                      "time": 1782043200,
                      "changes": [
                        {
                          "field": "leadgen",
                          "value": {
                            "leadgen_id": "lead-1"
                          }
                        }
                      ]
                    }
                  ]
                }
                """);

        assertThat(handler.supports(event)).isTrue();
    }

    @Test
    void persistsExtractedWebhookChanges() {
        MetaWebhookEventEntity event = event("""
                {
                  "object": "page",
                  "entry": [
                    {
                      "id": "page-1",
                      "time": 1782043200,
                      "changes": [
                        {
                          "field": "leadgen",
                          "value": {
                            "leadgen_id": "lead-1",
                            "form_id": "form-1"
                          }
                        }
                      ]
                    }
                  ]
                }
                """);
        when(repository.existsByWebhookEventIdAndEntryIdAndChangeFieldAndChangePayloadSha256(
                eq(event.getId()),
                eq("page-1"),
                eq("leadgen"),
                any()
        )).thenReturn(false);

        handler.handle(event);

        ArgumentCaptor<MetaWebhookChangeEntity> captor = ArgumentCaptor.forClass(MetaWebhookChangeEntity.class);
        verify(repository).save(captor.capture());
        MetaWebhookChangeEntity saved = captor.getValue();
        assertThat(saved.getWebhookEventId()).isEqualTo(event.getId());
        assertThat(saved.getObjectType()).isEqualTo("page");
        assertThat(saved.getEntryId()).isEqualTo("page-1");
        assertThat(saved.getChangeField()).isEqualTo("leadgen");
        assertThat(saved.getChangePayload()).contains("lead-1", "form-1");
        assertThat(saved.getChangePayloadSha256()).hasSize(64);
        assertThat(saved.getEventTime()).isEqualTo(Instant.parse("2026-06-21T12:00:00Z"));
        assertThat(saved.getStatus()).isEqualTo(MetaOperationStatus.RECEIVED);
        verify(domainChangeProcessor).apply(eq("page-1"), eq("leadgen"), any());
    }

    @Test
    void skipsAlreadyPersistedWebhookChange() {
        MetaWebhookEventEntity event = event("""
                {
                  "object": "page",
                  "entry": [
                    {
                      "id": "page-1",
                      "changes": [
                        {
                          "field": "feed",
                          "value": {
                            "item": "post-1"
                          }
                        }
                      ]
                    }
                  ]
                }
                """);
        when(repository.existsByWebhookEventIdAndEntryIdAndChangeFieldAndChangePayloadSha256(
                eq(event.getId()),
                eq("page-1"),
                eq("feed"),
                any()
        )).thenReturn(true);

        handler.handle(event);

        verify(repository, never()).save(any());
        verify(domainChangeProcessor).apply(eq("page-1"), eq("feed"), any());
    }

    private static MetaWebhookEventEntity event(String payload) {
        return MetaWebhookEventEntity.received(
                "page",
                payload,
                "payload-hash",
                "sha256=signature",
                MetaOperationStatus.VERIFIED
        );
    }
}
