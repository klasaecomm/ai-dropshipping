package dev.aidropshipping.metaadsexchange.meta.application;

import org.junit.jupiter.api.Test;
import org.springframework.amqp.AmqpRejectAndDontRequeueException;

import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class MetaAdsCommandListenerTests {

    private final MetaAdsCommandHandler handler = mock(MetaAdsCommandHandler.class);
    private final MetaAdsCommandListener listener = new MetaAdsCommandListener(handler);

    @Test
    void rejectsInvalidPayloadWithoutRequeue() {
        when(handler.handle("bad-payload")).thenThrow(new MetaAdsCommandPayloadException("Missing eventId"));

        assertThatThrownBy(() -> listener.onMetaAdsCommand("bad-payload"))
                .isInstanceOf(AmqpRejectAndDontRequeueException.class)
                .hasMessage("Invalid Meta ads command payload")
                .hasCauseInstanceOf(MetaAdsCommandPayloadException.class);
    }

    @Test
    void letsUnexpectedFailuresReachRabbitContainer() {
        when(handler.handle("payload")).thenThrow(new IllegalStateException("database unavailable"));

        assertThatThrownBy(() -> listener.onMetaAdsCommand("payload"))
                .isInstanceOf(IllegalStateException.class)
                .hasMessage("database unavailable");
    }

    @Test
    void delegatesValidPayloadToHandler() {
        listener.onMetaAdsCommand("payload");

        verify(handler).handle("payload");
    }
}
