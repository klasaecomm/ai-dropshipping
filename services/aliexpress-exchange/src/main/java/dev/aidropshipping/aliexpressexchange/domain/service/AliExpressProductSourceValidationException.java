package dev.aidropshipping.aliexpressexchange.domain.service;

public class AliExpressProductSourceValidationException extends RuntimeException {

    private final String field;

    public AliExpressProductSourceValidationException(String field, String message) {
        super(message);
        this.field = field;
    }

    public String field() {
        return field;
    }
}
