package dev.aidropshipping.aliexpressexchange.api;

import org.springframework.boot.context.properties.ConfigurationProperties;

@ConfigurationProperties(prefix = "aliexpress.oauth")
public record AliExpressOAuthAuthorizationProperties(
        String authorizeUrl,
        String callbackUrl,
        String defaultState
) {

    public AliExpressOAuthAuthorizationProperties {
        if (authorizeUrl == null || authorizeUrl.isBlank()) {
            authorizeUrl = "https://api-sg.aliexpress.com/oauth/authorize";
        }
        if (callbackUrl == null || callbackUrl.isBlank()) {
            callbackUrl = "http://localhost:8080/api/aliexpress/oauth/callback";
        }
        if (defaultState == null || defaultState.isBlank()) {
            defaultState = "ai-dropshipping";
        }
    }
}
