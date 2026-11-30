package dev.aidropshipping.aliexpressexchange.domain.model;

public class AliExpressOrderConflictException extends RuntimeException {

    public AliExpressOrderConflictException(String externalOrderId) {
        super("AliExpress order " + externalOrderId + " is already processing or requires reconciliation");
    }
}
