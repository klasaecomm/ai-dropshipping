package dev.aidropshipping.aliexpressexchange.domain.model;

import java.util.Locale;

public class AliExpressSourceRejectedException extends RuntimeException implements KnownAliExpressOrderRejection {

    private static final String[] SOURCE_ERROR_MARKERS = {
            "SKU_NOT_EXIST",
            "PRODUCT_NOT_EXIST",
            "PRODUCT_OFFLINE",
            "PRODUCT_NOT_AVAILABLE",
            "OUT_OF_STOCK",
            "STOCK_NOT_ENOUGH",
            "INVENTORY_NOT_ENOUGH",
            "NO_STOCK"
    };

    public AliExpressSourceRejectedException(String message, Throwable cause) {
        super(message, cause);
    }

    public static boolean matches(String message) {
        if (message == null || message.isBlank()) {
            return false;
        }
        String normalized = message.toUpperCase(Locale.ROOT);
        for (String marker : SOURCE_ERROR_MARKERS) {
            if (normalized.contains(marker)) {
                return true;
            }
        }
        return false;
    }
}
