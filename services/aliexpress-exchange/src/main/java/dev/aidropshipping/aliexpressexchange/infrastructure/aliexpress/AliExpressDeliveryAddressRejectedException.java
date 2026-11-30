package dev.aidropshipping.aliexpressexchange.infrastructure.aliexpress;

import java.util.Locale;
import dev.aidropshipping.aliexpressexchange.domain.model.KnownAliExpressOrderRejection;

public class AliExpressDeliveryAddressRejectedException extends AliExpressApiException
        implements KnownAliExpressOrderRejection {

    private static final String ADDRESS_VALIDATION_ERROR = "B_DROPSHIPPER_DELIVERY_ADDRESS_VALIDATE_FAIL";

    public AliExpressDeliveryAddressRejectedException(String message) {
        super(message);
    }

    public static boolean matches(String message) {
        if (message == null) {
            return false;
        }
        String normalized = message.toUpperCase(Locale.ROOT);
        return normalized.contains(ADDRESS_VALIDATION_ERROR)
                || normalized.contains("DELIVERY_ADDRESS_VALIDATE");
    }
}
