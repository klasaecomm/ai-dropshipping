package dev.aidropshipping.metaadsexchange.saga.application;

import lombok.RequiredArgsConstructor;
import org.springframework.amqp.rabbit.annotation.RabbitListener;
import org.springframework.stereotype.Component;

@Component
@RequiredArgsConstructor
class CampaignLaunchRequestedListener {

    private final CampaignLaunchSagaHandler handler;

    @RabbitListener(queues = "${app.rabbitmq.campaign-launch-queue}")
    public void onCampaignLaunchRequested(String payload) {
        handler.handle(payload);
    }
}
