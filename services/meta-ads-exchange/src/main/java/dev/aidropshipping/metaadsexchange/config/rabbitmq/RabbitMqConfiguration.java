package dev.aidropshipping.metaadsexchange.config.rabbitmq;

import org.springframework.amqp.core.Binding;
import org.springframework.amqp.core.BindingBuilder;
import org.springframework.amqp.core.DirectExchange;
import org.springframework.amqp.core.Queue;
import org.springframework.amqp.core.QueueBuilder;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

@Configuration
@EnableConfigurationProperties(RabbitMqProperties.class)
class RabbitMqConfiguration {

    @Bean
    DirectExchange metaAdsExchange(RabbitMqProperties properties) {
        return new DirectExchange(properties.exchange(), true, false);
    }

    @Bean
    DirectExchange metaAdsDeadLetterExchange(RabbitMqProperties properties) {
        return new DirectExchange(properties.deadLetterExchange(), true, false);
    }

    @Bean
    Queue campaignLaunchQueue(RabbitMqProperties properties) {
        return QueueBuilder.durable(properties.campaignLaunchQueue())
                .deadLetterExchange(properties.deadLetterExchange())
                .deadLetterRoutingKey(properties.campaignLaunchDeadLetterRoutingKey())
                .build();
    }

    @Bean
    Queue metaAdsCommandQueue(RabbitMqProperties properties) {
        return QueueBuilder.durable(properties.metaAdsCommandQueue())
                .deadLetterExchange(properties.deadLetterExchange())
                .deadLetterRoutingKey(properties.metaAdsCommandDeadLetterRoutingKey())
                .build();
    }

    @Bean
    Queue fullLaunchQueue(RabbitMqProperties properties) {
        return QueueBuilder.durable(properties.fullLaunchQueue())
                .deadLetterExchange(properties.deadLetterExchange())
                .deadLetterRoutingKey(properties.fullLaunchDeadLetterRoutingKey())
                .build();
    }

    @Bean
    Queue campaignLaunchDeadLetterQueue(RabbitMqProperties properties) {
        return QueueBuilder.durable(properties.campaignLaunchDeadLetterQueue()).build();
    }

    @Bean
    Queue metaAdsCommandDeadLetterQueue(RabbitMqProperties properties) {
        return QueueBuilder.durable(properties.metaAdsCommandDeadLetterQueue()).build();
    }

    @Bean
    Queue fullLaunchDeadLetterQueue(RabbitMqProperties properties) {
        return QueueBuilder.durable(properties.fullLaunchDeadLetterQueue()).build();
    }

    @Bean
    Binding campaignLaunchBinding(
            Queue campaignLaunchQueue,
            DirectExchange metaAdsExchange,
            RabbitMqProperties properties
    ) {
        return BindingBuilder.bind(campaignLaunchQueue)
                .to(metaAdsExchange)
                .with(properties.campaignLaunchRoutingKey());
    }

    @Bean
    Binding metaAdsCommandBinding(
            Queue metaAdsCommandQueue,
            DirectExchange metaAdsExchange,
            RabbitMqProperties properties
    ) {
        return BindingBuilder.bind(metaAdsCommandQueue)
                .to(metaAdsExchange)
                .with(properties.metaAdsCommandRoutingKey());
    }

    @Bean
    Binding fullLaunchBinding(
            Queue fullLaunchQueue,
            DirectExchange metaAdsExchange,
            RabbitMqProperties properties
    ) {
        return BindingBuilder.bind(fullLaunchQueue)
                .to(metaAdsExchange)
                .with(properties.fullLaunchRoutingKey());
    }

    @Bean
    Binding campaignLaunchDeadLetterBinding(
            Queue campaignLaunchDeadLetterQueue,
            DirectExchange metaAdsDeadLetterExchange,
            RabbitMqProperties properties
    ) {
        return BindingBuilder.bind(campaignLaunchDeadLetterQueue)
                .to(metaAdsDeadLetterExchange)
                .with(properties.campaignLaunchDeadLetterRoutingKey());
    }

    @Bean
    Binding metaAdsCommandDeadLetterBinding(
            Queue metaAdsCommandDeadLetterQueue,
            DirectExchange metaAdsDeadLetterExchange,
            RabbitMqProperties properties
    ) {
        return BindingBuilder.bind(metaAdsCommandDeadLetterQueue)
                .to(metaAdsDeadLetterExchange)
                .with(properties.metaAdsCommandDeadLetterRoutingKey());
    }

    @Bean
    Binding fullLaunchDeadLetterBinding(
            Queue fullLaunchDeadLetterQueue,
            DirectExchange metaAdsDeadLetterExchange,
            RabbitMqProperties properties
    ) {
        return BindingBuilder.bind(fullLaunchDeadLetterQueue)
                .to(metaAdsDeadLetterExchange)
                .with(properties.fullLaunchDeadLetterRoutingKey());
    }
}
