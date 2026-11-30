package dev.aidropshipping.aliexpressexchange.infrastructure.aliexpress;

import org.springframework.boot.context.properties.ConfigurationProperties;

@ConfigurationProperties(prefix = "aliexpress.order-create")
public record AliExpressOrderCreateProperties(
        boolean tryToPayEnabled,
        String payCurrency
) {

    public AliExpressOrderCreateProperties {
        if (payCurrency == null || payCurrency.isBlank()) {
            payCurrency = "USD";
        } else {
            payCurrency = payCurrency.trim().toUpperCase();
        }
    }
}
