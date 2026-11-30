package dev.aidropshipping.metaadsexchange.config.meta;

import com.facebook.ads.sdk.APIContext;
import org.springframework.boot.context.properties.ConfigurationProperties;

@ConfigurationProperties(prefix = "app.meta")
public record MetaBusinessSdkProperties(
        String appSecret,
        String appId,
        String apiVersion,
        String endpointBase,
        String videoEndpointBase,
        boolean debug,
        boolean crashReportEnabled,
        boolean writeEnabled,
        boolean appSecretProofEnabled,
        String tokenEncryptionKey,
        long accountHealthCheckDelayMs
) {

    public MetaBusinessSdkProperties {
        apiVersion = hasText(apiVersion) ? apiVersion : APIContext.DEFAULT_API_VERSION;
        endpointBase = hasText(endpointBase) ? endpointBase : APIContext.DEFAULT_API_BASE;
        videoEndpointBase = hasText(videoEndpointBase) ? videoEndpointBase : APIContext.DEFAULT_VIDEO_API_BASE;
    }

    private static boolean hasText(String value) {
        return value != null && !value.isBlank();
    }
}
