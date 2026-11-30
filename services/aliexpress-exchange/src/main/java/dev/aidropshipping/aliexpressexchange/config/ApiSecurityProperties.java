package dev.aidropshipping.aliexpressexchange.config;

import org.springframework.boot.context.properties.ConfigurationProperties;

@ConfigurationProperties(prefix = "app.security")
public record ApiSecurityProperties(String serviceToken) {
}
