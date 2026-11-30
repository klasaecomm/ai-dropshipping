package dev.aidropshipping.bffaimarketing.config;

import java.time.Duration;
import org.springframework.boot.context.properties.ConfigurationProperties;

@ConfigurationProperties(prefix = "app.aliexpress-orders")
public record AliExpressOrderCacheProperties(Duration cacheTtl) {

    public AliExpressOrderCacheProperties {
        if (cacheTtl == null || cacheTtl.isNegative() || cacheTtl.isZero()) {
            cacheTtl = Duration.ofMinutes(5);
        }
    }
}
