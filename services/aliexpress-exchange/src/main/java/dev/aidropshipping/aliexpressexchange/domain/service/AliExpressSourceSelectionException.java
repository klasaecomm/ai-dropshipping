package dev.aidropshipping.aliexpressexchange.domain.service;

import dev.aidropshipping.aliexpressexchange.domain.model.LocalProductId;

public class AliExpressSourceSelectionException extends RuntimeException {

    public AliExpressSourceSelectionException(LocalProductId localProductId, String message) {
        super("Cannot select AliExpress source for local product " + localProductId.value() + ": " + message);
    }
}
