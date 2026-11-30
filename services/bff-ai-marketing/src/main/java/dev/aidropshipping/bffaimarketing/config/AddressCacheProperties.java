package dev.aidropshipping.bffaimarketing.config;

import org.springframework.boot.context.properties.ConfigurationProperties;

@ConfigurationProperties(prefix = "app.address-cache")
public record AddressCacheProperties(
        String baseUrl,
        boolean enabled,
        boolean failOnUnavailable,
        double minimumConfidence
) {

    public AddressCacheProperties {
        if (baseUrl == null || baseUrl.isBlank()) {
            baseUrl = "http://localhost:8080";
        }
        if (!Double.isFinite(minimumConfidence) || minimumConfidence < 0.0 || minimumConfidence > 1.0) {
            throw new IllegalArgumentException("Address cache minimum confidence must be between 0 and 1");
        }
    }
}
