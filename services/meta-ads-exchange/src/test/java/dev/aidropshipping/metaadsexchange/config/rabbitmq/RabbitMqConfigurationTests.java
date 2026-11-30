package dev.aidropshipping.metaadsexchange.config.rabbitmq;

import java.time.Duration;

import org.junit.jupiter.api.Test;
import org.springframework.amqp.core.Binding;
import org.springframework.amqp.core.DirectExchange;
import org.springframework.amqp.core.Queue;

import static org.assertj.core.api.Assertions.assertThat;

class RabbitMqConfigurationTests {

    private final RabbitMqConfiguration configuration = new RabbitMqConfiguration();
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

    @Test
    void declaresMainQueuesWithDeadLetterExchange() {
        Queue campaignQueue = configuration.campaignLaunchQueue(properties);
        Queue fullLaunchQueue = configuration.fullLaunchQueue(properties);
        Queue commandQueue = configuration.metaAdsCommandQueue(properties);

        assertThat(campaignQueue.getArguments())
                .containsEntry("x-dead-letter-exchange", "meta.ads.exchange.test.dlx")
                .containsEntry("x-dead-letter-routing-key", "meta.campaign.launch.requested.test.dead");
        assertThat(fullLaunchQueue.getArguments())
                .containsEntry("x-dead-letter-exchange", "meta.ads.exchange.test.dlx")
                .containsEntry("x-dead-letter-routing-key", "meta.full.launch.requested.test.dead");
        assertThat(commandQueue.getArguments())
                .containsEntry("x-dead-letter-exchange", "meta.ads.exchange.test.dlx")
                .containsEntry("x-dead-letter-routing-key", "meta.ads.command.test.dead");
    }

    @Test
    void bindsDeadLetterQueuesToDeadLetterExchange() {
        DirectExchange deadLetterExchange = configuration.metaAdsDeadLetterExchange(properties);

        Binding campaignBinding = configuration.campaignLaunchDeadLetterBinding(
                configuration.campaignLaunchDeadLetterQueue(properties),
                deadLetterExchange,
                properties
        );
        Binding fullLaunchBinding = configuration.fullLaunchDeadLetterBinding(
                configuration.fullLaunchDeadLetterQueue(properties),
                deadLetterExchange,
                properties
        );
        Binding commandBinding = configuration.metaAdsCommandDeadLetterBinding(
                configuration.metaAdsCommandDeadLetterQueue(properties),
                deadLetterExchange,
                properties
        );

        assertThat(campaignBinding.getExchange()).isEqualTo("meta.ads.exchange.test.dlx");
        assertThat(campaignBinding.getRoutingKey()).isEqualTo("meta.campaign.launch.requested.test.dead");
        assertThat(fullLaunchBinding.getExchange()).isEqualTo("meta.ads.exchange.test.dlx");
        assertThat(fullLaunchBinding.getRoutingKey()).isEqualTo("meta.full.launch.requested.test.dead");
        assertThat(commandBinding.getExchange()).isEqualTo("meta.ads.exchange.test.dlx");
        assertThat(commandBinding.getRoutingKey()).isEqualTo("meta.ads.command.test.dead");
    }
}
