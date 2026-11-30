package dev.aidropshipping.metaadsexchange.config.alerts;

import org.springframework.boot.context.properties.ConfigurationProperties;

@ConfigurationProperties(prefix = "app.alerts")
public record AppAlertsProperties(Slack slack, Telegram telegram) {

    public record Slack(boolean enabled, String webhookUrl) {
    }

    public record Telegram(boolean enabled, String botToken, String chatId) {
    }
}
