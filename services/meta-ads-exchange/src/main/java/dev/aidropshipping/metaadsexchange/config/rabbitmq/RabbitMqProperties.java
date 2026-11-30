package dev.aidropshipping.metaadsexchange.config.rabbitmq;

import java.time.Duration;

import org.springframework.boot.context.properties.ConfigurationProperties;

@ConfigurationProperties(prefix = "app.rabbitmq")
public record RabbitMqProperties(
        String exchange,
        String deadLetterExchange,
        String campaignLaunchQueue,
        String campaignLaunchRoutingKey,
        String campaignLaunchDeadLetterQueue,
        String campaignLaunchDeadLetterRoutingKey,
        String fullLaunchQueue,
        String fullLaunchRoutingKey,
        String fullLaunchDeadLetterQueue,
        String fullLaunchDeadLetterRoutingKey,
        String metaAdsCommandQueue,
        String metaAdsCommandRoutingKey,
        String metaAdsCommandDeadLetterQueue,
        String metaAdsCommandDeadLetterRoutingKey,
        Duration publisherConfirmTimeout
) {

    public RabbitMqProperties {
        exchange = hasText(exchange) ? exchange : "meta.ads.exchange";
        deadLetterExchange = hasText(deadLetterExchange) ? deadLetterExchange : exchange + ".dlx";
        campaignLaunchQueue = hasText(campaignLaunchQueue) ? campaignLaunchQueue : "meta.ads.campaign-launch";
        campaignLaunchRoutingKey = hasText(campaignLaunchRoutingKey)
                ? campaignLaunchRoutingKey
                : "meta.campaign.launch.requested";
        campaignLaunchDeadLetterQueue = hasText(campaignLaunchDeadLetterQueue)
                ? campaignLaunchDeadLetterQueue
                : campaignLaunchQueue + ".dlq";
        campaignLaunchDeadLetterRoutingKey = hasText(campaignLaunchDeadLetterRoutingKey)
                ? campaignLaunchDeadLetterRoutingKey
                : campaignLaunchRoutingKey + ".dead";
        fullLaunchQueue = hasText(fullLaunchQueue) ? fullLaunchQueue : "meta.ads.full-launch";
        fullLaunchRoutingKey = hasText(fullLaunchRoutingKey)
                ? fullLaunchRoutingKey
                : "meta.full.launch.requested";
        fullLaunchDeadLetterQueue = hasText(fullLaunchDeadLetterQueue)
                ? fullLaunchDeadLetterQueue
                : fullLaunchQueue + ".dlq";
        fullLaunchDeadLetterRoutingKey = hasText(fullLaunchDeadLetterRoutingKey)
                ? fullLaunchDeadLetterRoutingKey
                : fullLaunchRoutingKey + ".dead";
        metaAdsCommandQueue = hasText(metaAdsCommandQueue) ? metaAdsCommandQueue : "meta.ads.commands";
        metaAdsCommandRoutingKey = hasText(metaAdsCommandRoutingKey)
                ? metaAdsCommandRoutingKey
                : "meta.ads.command";
        metaAdsCommandDeadLetterQueue = hasText(metaAdsCommandDeadLetterQueue)
                ? metaAdsCommandDeadLetterQueue
                : metaAdsCommandQueue + ".dlq";
        metaAdsCommandDeadLetterRoutingKey = hasText(metaAdsCommandDeadLetterRoutingKey)
                ? metaAdsCommandDeadLetterRoutingKey
                : metaAdsCommandRoutingKey + ".dead";
        publisherConfirmTimeout = publisherConfirmTimeout != null ? publisherConfirmTimeout : Duration.ofSeconds(5);
    }

    private static boolean hasText(String value) {
        return value != null && !value.isBlank();
    }
}
