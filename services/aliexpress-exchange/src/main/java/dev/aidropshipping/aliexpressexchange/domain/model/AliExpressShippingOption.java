package dev.aidropshipping.aliexpressexchange.domain.model;

import java.math.BigDecimal;

public record AliExpressShippingOption(
        String serviceName,
        String estimatedDeliveryTime,
        BigDecimal freightAmount,
        String freightCurrency,
        String errorCode,
        String errorDescription
) {

    public AliExpressShippingOption {
        if (serviceName == null || serviceName.isBlank()) {
            throw new IllegalArgumentException("AliExpress shipping service name is required");
        }
    }
}
