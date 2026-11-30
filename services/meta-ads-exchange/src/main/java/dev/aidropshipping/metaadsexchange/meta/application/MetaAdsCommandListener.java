package dev.aidropshipping.metaadsexchange.meta.application;

import org.springframework.amqp.AmqpRejectAndDontRequeueException;
import org.springframework.amqp.rabbit.annotation.RabbitListener;
import org.springframework.stereotype.Component;

@Component
class MetaAdsCommandListener {

    private final MetaAdsCommandHandler handler;

    MetaAdsCommandListener(MetaAdsCommandHandler handler) {
        this.handler = handler;
    }

    @RabbitListener(queues = "${app.rabbitmq.meta-ads-command-queue}")
    public void onMetaAdsCommand(String payload) {
        try {
            handler.handle(payload);
        } catch (MetaAdsCommandPayloadException exception) {
            throw new AmqpRejectAndDontRequeueException("Invalid Meta ads command payload", exception);
        }
    }
}
