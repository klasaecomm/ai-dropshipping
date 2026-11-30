package dev.aidropshipping.metaadsexchange.outbox.application;

import java.time.Duration;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;

import lombok.RequiredArgsConstructor;
import org.springframework.amqp.core.Message;
import org.springframework.amqp.core.MessageProperties;
import org.springframework.amqp.rabbit.connection.CorrelationData;
import org.springframework.amqp.rabbit.core.RabbitTemplate;
import org.springframework.stereotype.Service;
import dev.aidropshipping.metaadsexchange.config.rabbitmq.RabbitMqProperties;
import dev.aidropshipping.metaadsexchange.outbox.persistence.OutboxEventEntity;

@Service
@RequiredArgsConstructor
class RabbitMqOutboxPublisher implements OutboxPublisher {

    private static final String CAMPAIGN_LAUNCH_REQUESTED_EVENT = "CampaignLaunchRequested";
    private static final String FULL_LAUNCH_REQUESTED_EVENT = "MetaFullLaunchRequested";

    private final RabbitTemplate rabbitTemplate;
    private final RabbitMqProperties properties;

    @Override
    public void publish(OutboxEventEntity event) {
        CorrelationData correlationData = new CorrelationData(event.getId().toString());
        rabbitTemplate.convertAndSend(
                properties.exchange(),
                routingKeyFor(event),
                event.getPayload(),
                message -> enrichHeaders(message, event),
                correlationData
        );
        awaitPublisherConfirm(event, correlationData);
    }

    private String routingKeyFor(OutboxEventEntity event) {
        if (CAMPAIGN_LAUNCH_REQUESTED_EVENT.equals(event.getEventType())) {
            return properties.campaignLaunchRoutingKey();
        }
        if (FULL_LAUNCH_REQUESTED_EVENT.equals(event.getEventType())) {
            return properties.fullLaunchRoutingKey();
        }
        throw new IllegalArgumentException("No RabbitMQ routing key configured for event type: " + event.getEventType());
    }

    private static Message enrichHeaders(Message message, OutboxEventEntity event) {
        MessageProperties messageProperties = message.getMessageProperties();
        messageProperties.setMessageId(event.getId().toString());
        messageProperties.setHeader("eventId", event.getId().toString());
        messageProperties.setHeader("eventType", event.getEventType());
        messageProperties.setHeader("aggregateType", event.getAggregateType());
        messageProperties.setHeader("aggregateId", event.getAggregateId());
        messageProperties.setHeader("ownerUserId", event.getOwnerUserId());
        return message;
    }

    private void awaitPublisherConfirm(OutboxEventEntity event, CorrelationData correlationData) {
        Duration timeout = properties.publisherConfirmTimeout();
        if (timeout.isZero() || timeout.isNegative()) {
            return;
        }
        try {
            CorrelationData.Confirm confirm = correlationData.getFuture().get(timeout.toMillis(), TimeUnit.MILLISECONDS);
            if (!confirm.ack()) {
                throw new IllegalStateException("RabbitMQ did not confirm outbox event %s: %s"
                        .formatted(event.getId(), confirm.reason()));
            }
        } catch (InterruptedException exception) {
            Thread.currentThread().interrupt();
            throw new IllegalStateException("Interrupted while waiting for RabbitMQ publisher confirm for outbox event "
                    + event.getId(), exception);
        } catch (ExecutionException | TimeoutException exception) {
            throw new IllegalStateException("RabbitMQ publisher confirm failed for outbox event " + event.getId(), exception);
        }
    }
}
