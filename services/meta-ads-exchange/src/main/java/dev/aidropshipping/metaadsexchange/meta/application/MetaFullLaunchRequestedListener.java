package dev.aidropshipping.metaadsexchange.meta.application;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import lombok.RequiredArgsConstructor;
import org.springframework.amqp.AmqpRejectAndDontRequeueException;
import org.springframework.amqp.rabbit.annotation.RabbitListener;
import org.springframework.stereotype.Component;

@Component
@RequiredArgsConstructor
class MetaFullLaunchRequestedListener {

    private final MetaFullLaunchService service;
    private final ObjectMapper objectMapper;

    @RabbitListener(queues = "${app.rabbitmq.full-launch-queue}")
    public void onFullLaunchRequested(String payload) {
        MetaFullLaunchRequestedPayload request = payload(payload);
        service.executeAccepted(request.requestId());
    }

    private MetaFullLaunchRequestedPayload payload(String raw) {
        try {
            return objectMapper.readValue(raw, MetaFullLaunchRequestedPayload.class);
        } catch (JsonProcessingException exception) {
            throw new AmqpRejectAndDontRequeueException("Invalid full launch payload", exception);
        }
    }
}
