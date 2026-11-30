package dev.aidropshipping.metaadsexchange.config.meta;

import org.springframework.boot.context.properties.ConfigurationProperties;

@ConfigurationProperties(prefix = "app.meta.graph")
public record MetaGraphApiProperties(
        String baseUrl,
        String webhookVerifyToken
) {

    public MetaGraphApiProperties {
        baseUrl = hasText(baseUrl) ? baseUrl : "https://graph.facebook.com/v25.0";
    }

    private static boolean hasText(String value) {
        return value != null && !value.isBlank();
    }
}
