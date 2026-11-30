package dev.aidropshipping.aliexpressexchange.infrastructure.aliexpress;

import org.springframework.boot.context.properties.ConfigurationProperties;

@ConfigurationProperties(prefix = "aliexpress.api")
public record AliExpressApiProperties(
        String baseUrl,
        String appKey,
        String appSecret,
        String accessToken,
        String refreshToken,
        long accessTokenExpiresIn,
        long refreshTokenExpiresIn,
        String format,
        String version,
        String signMethod
) {

    public AliExpressApiProperties {
        if (baseUrl == null || baseUrl.isBlank()) {
            baseUrl = "https://api-sg.aliexpress.com/sync";
        }
        if (format == null || format.isBlank()) {
            format = "json";
        }
        if (version == null || version.isBlank()) {
            version = "2.0";
        }
        if (signMethod == null || signMethod.isBlank()) {
            signMethod = "sha256";
        }
    }
}
