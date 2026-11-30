package dev.aidropshipping.aliexpressexchange.domain.service;

import dev.aidropshipping.aliexpressexchange.domain.model.LocalProductId;

public class MissingProductAliExpressMappingException extends RuntimeException {

    public MissingProductAliExpressMappingException(LocalProductId localProductId) {
        super("Missing AliExpress mapping for local product: " + localProductId.value());
    }
}
