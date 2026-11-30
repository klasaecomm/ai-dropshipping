package dev.aidropshipping.bffaimarketing.config;

import java.time.Duration;
import org.springframework.boot.context.properties.ConfigurationProperties;

@ConfigurationProperties(prefix = "app.stripe.webhook")
public record StripeWebhookProperties(
        String secret,
        Duration tolerance,
        boolean fulfillmentEnabled
) {

    public StripeWebhookProperties {
        if (tolerance == null || tolerance.isNegative() || tolerance.isZero()) {
            tolerance = Duration.ofMinutes(5);
        }
    }
}
