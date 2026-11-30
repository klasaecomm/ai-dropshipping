package dev.aidropshipping.bffaimarketing.config;

import java.time.Duration;
import org.springframework.boot.context.properties.ConfigurationProperties;

@ConfigurationProperties(prefix = "app.aliexpress-exchange")
public record AliExpressExchangeProperties(
        String baseUrl,
        String serviceToken,
        Duration connectTimeout,
        Duration readTimeout
) {

    public AliExpressExchangeProperties {
        if (connectTimeout == null || connectTimeout.isNegative() || connectTimeout.isZero()) {
            connectTimeout = Duration.ofSeconds(3);
        }
        if (readTimeout == null || readTimeout.isNegative() || readTimeout.isZero()) {
            readTimeout = Duration.ofSeconds(20);
        }
    }
}
