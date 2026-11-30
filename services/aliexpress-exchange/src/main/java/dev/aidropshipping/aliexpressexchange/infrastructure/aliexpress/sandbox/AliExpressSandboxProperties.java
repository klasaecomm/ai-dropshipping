package dev.aidropshipping.aliexpressexchange.infrastructure.aliexpress.sandbox;

import org.springframework.boot.context.properties.ConfigurationProperties;

@ConfigurationProperties(prefix = "aliexpress.sandbox")
public record AliExpressSandboxProperties(
        String orderIdPrefix,
        String trackingPrefix,
        String initialOrderStatus,
        String initialTrackingStatus
) {

    public AliExpressSandboxProperties {
        if (orderIdPrefix == null || orderIdPrefix.isBlank()) {
            orderIdPrefix = "SANDBOX-AE";
        }
        if (trackingPrefix == null || trackingPrefix.isBlank()) {
            trackingPrefix = "LP-SANDBOX";
        }
        if (initialOrderStatus == null || initialOrderStatus.isBlank()) {
            initialOrderStatus = "WAIT_SELLER_SEND_GOODS";
        }
        if (initialTrackingStatus == null || initialTrackingStatus.isBlank()) {
            initialTrackingStatus = "ACCEPTED_BY_CARRIER";
        }
    }
}
