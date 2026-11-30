package dev.aidropshipping.aliexpressexchange.infrastructure.aliexpress;

public class AliExpressApiException extends RuntimeException {

    public AliExpressApiException(String message) {
        super(message);
    }

    public AliExpressApiException(String message, Throwable cause) {
        super(message, cause);
    }
}
