package dev.aidropshipping.aliexpressexchange.infrastructure.aliexpress;

import java.time.Duration;
import org.springframework.boot.context.properties.ConfigurationProperties;

@ConfigurationProperties(prefix = "aliexpress.api.rate-limit")
public record AliExpressRateLimitProperties(
        Boolean enabled,
        Long capacity,
        Long refillTokens,
        Duration refillPeriod,
        Duration maxWait
) {

    public AliExpressRateLimitProperties {
        if (enabled == null) {
            enabled = true;
        }
        if (capacity == null) {
            capacity = 2L;
        }
        if (refillTokens == null) {
            refillTokens = capacity;
        }
        if (refillPeriod == null) {
            refillPeriod = Duration.ofSeconds(1);
        }
        if (maxWait == null) {
            maxWait = Duration.ofSeconds(3);
        }
        if (capacity < 1) {
            throw new IllegalArgumentException("AliExpress rate limit capacity must be positive");
        }
        if (refillTokens < 1) {
            throw new IllegalArgumentException("AliExpress rate limit refill tokens must be positive");
        }
        if (refillPeriod.isZero() || refillPeriod.isNegative()) {
            throw new IllegalArgumentException("AliExpress rate limit refill period must be positive");
        }
        if (maxWait.isNegative()) {
            throw new IllegalArgumentException("AliExpress rate limit max wait cannot be negative");
        }
    }

    boolean isEnabled() {
        return enabled;
    }
}
