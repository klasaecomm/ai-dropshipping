package dev.aidropshipping.metaadsexchange.outbox.application;

import java.time.Duration;

import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.amqp.core.Message;
import org.springframework.amqp.core.MessagePostProcessor;
import org.springframework.amqp.core.MessageProperties;
import org.springframework.amqp.rabbit.connection.CorrelationData;
import org.springframework.amqp.rabbit.core.RabbitTemplate;
import dev.aidropshipping.metaadsexchange.config.rabbitmq.RabbitMqProperties;
import dev.aidropshipping.metaadsexchange.outbox.persistence.OutboxEventEntity;
import dev.aidropshipping.metaadsexchange.saga.application.CampaignLaunchSagaService;

import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;

class RabbitMqOutboxPublisherTests {

    private final RabbitTemplate rabbitTemplate = mock(RabbitTemplate.class);
    private final RabbitMqProperties properties = new RabbitMqProperties(
            "meta.ads.exchange.test",
            "meta.ads.exchange.test.dlx",
            "meta.ads.campaign-launch.test",
            "meta.campaign.launch.requested.test",
            "meta.ads.campaign-launch.test.dlq",
            "meta.campaign.launch.requested.test.dead",
            "meta.ads.full-launch.test",
            "meta.full.launch.requested.test",
            "meta.ads.full-launch.test.dlq",
            "meta.full.launch.requested.test.dead",
            "meta.ads.commands.test",
            "meta.ads.command.test",
            "meta.ads.commands.test.dlq",
            "meta.ads.command.test.dead",
            Duration.ZERO
    );
    private final RabbitMqOutboxPublisher publisher = new RabbitMqOutboxPublisher(rabbitTemplate, properties);

    @Test
    void publishesCampaignLaunchEventWithExpectedRoutingKeyAndHeaders() throws Exception {
        OutboxEventEntity event = OutboxEventEntity.create(
                "MetaCampaignLaunchRequest",
                "request-1",
                "user-1",
                CampaignLaunchSagaService.EVENT_TYPE,
                "{\"requestId\":\"request-1\"}"
        );
        ArgumentCaptor<MessagePostProcessor> postProcessorCaptor = ArgumentCaptor.forClass(MessagePostProcessor.class);

        publisher.publish(event);

        verify(rabbitTemplate).convertAndSend(
                eq("meta.ads.exchange.test"),
                eq("meta.campaign.launch.requested.test"),
                eq("{\"requestId\":\"request-1\"}"),
                postProcessorCaptor.capture(),
                org.mockito.ArgumentMatchers.any(CorrelationData.class)
        );

        MessageProperties messageProperties = new MessageProperties();
        Message message = new Message(new byte[0], messageProperties);
        postProcessorCaptor.getValue().postProcessMessage(message);

        assertThat(messageProperties.getMessageId()).isEqualTo(event.getId().toString());
        assertThat(messageProperties.getHeaders())
                .containsEntry("eventId", event.getId().toString())
                .containsEntry("eventType", CampaignLaunchSagaService.EVENT_TYPE)
                .containsEntry("aggregateType", "MetaCampaignLaunchRequest")
                .containsEntry("aggregateId", "request-1")
                .containsEntry("ownerUserId", "user-1");
    }

    @Test
    void publishesFullLaunchEventWithExpectedRoutingKey() {
        OutboxEventEntity event = OutboxEventEntity.create(
                "MetaFullLaunchRequest",
                "request-1",
                "user-1",
                dev.aidropshipping.metaadsexchange.meta.application.MetaFullLaunchService.FULL_LAUNCH_EVENT_TYPE,
                "{\"requestId\":\"request-1\"}"
        );

        publisher.publish(event);

        verify(rabbitTemplate).convertAndSend(
                eq("meta.ads.exchange.test"),
                eq("meta.full.launch.requested.test"),
                eq("{\"requestId\":\"request-1\"}"),
                org.mockito.ArgumentMatchers.any(MessagePostProcessor.class),
                org.mockito.ArgumentMatchers.any(CorrelationData.class)
        );
    }

    @Test
    void waitsForPublisherConfirmWhenConfirmTimeoutIsEnabled() {
        RabbitMqOutboxPublisher confirmingPublisher = new RabbitMqOutboxPublisher(rabbitTemplate, confirmingProperties());
        OutboxEventEntity event = OutboxEventEntity.create(
                "MetaCampaignLaunchRequest",
                "request-1",
                "user-1",
                CampaignLaunchSagaService.EVENT_TYPE,
                "{\"requestId\":\"request-1\"}"
        );
        doAnswer(invocation -> {
            CorrelationData correlationData = invocation.getArgument(4);
            correlationData.getFuture().complete(new CorrelationData.Confirm(true, null));
            return null;
        }).when(rabbitTemplate).convertAndSend(
                eq("meta.ads.exchange.test"),
                eq("meta.campaign.launch.requested.test"),
                eq("{\"requestId\":\"request-1\"}"),
                any(MessagePostProcessor.class),
                any(CorrelationData.class)
        );

        confirmingPublisher.publish(event);

        verify(rabbitTemplate).convertAndSend(
                eq("meta.ads.exchange.test"),
                eq("meta.campaign.launch.requested.test"),
                eq("{\"requestId\":\"request-1\"}"),
                any(MessagePostProcessor.class),
                any(CorrelationData.class)
        );
    }

    @Test
    void failsPublishWhenBrokerNacksPublisherConfirm() {
        RabbitMqOutboxPublisher confirmingPublisher = new RabbitMqOutboxPublisher(rabbitTemplate, confirmingProperties());
        OutboxEventEntity event = OutboxEventEntity.create(
                "MetaCampaignLaunchRequest",
                "request-1",
                "user-1",
                CampaignLaunchSagaService.EVENT_TYPE,
                "{\"requestId\":\"request-1\"}"
        );
        doAnswer(invocation -> {
            CorrelationData correlationData = invocation.getArgument(4);
            correlationData.getFuture().complete(new CorrelationData.Confirm(false, "no route"));
            return null;
        }).when(rabbitTemplate).convertAndSend(
                eq("meta.ads.exchange.test"),
                eq("meta.campaign.launch.requested.test"),
                eq("{\"requestId\":\"request-1\"}"),
                any(MessagePostProcessor.class),
                any(CorrelationData.class)
        );

        assertThatThrownBy(() -> confirmingPublisher.publish(event))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("did not confirm");
    }

    private static RabbitMqProperties confirmingProperties() {
        return new RabbitMqProperties(
                "meta.ads.exchange.test",
                "meta.ads.exchange.test.dlx",
                "meta.ads.campaign-launch.test",
                "meta.campaign.launch.requested.test",
                "meta.ads.campaign-launch.test.dlq",
                "meta.campaign.launch.requested.test.dead",
                "meta.ads.full-launch.test",
                "meta.full.launch.requested.test",
                "meta.ads.full-launch.test.dlq",
                "meta.full.launch.requested.test.dead",
                "meta.ads.commands.test",
                "meta.ads.command.test",
                "meta.ads.commands.test.dlq",
                "meta.ads.command.test.dead",
                Duration.ofSeconds(1)
        );
    }
}
