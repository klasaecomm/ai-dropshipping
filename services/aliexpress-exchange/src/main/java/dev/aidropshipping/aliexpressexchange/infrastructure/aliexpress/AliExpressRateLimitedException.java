package dev.aidropshipping.aliexpressexchange.infrastructure.aliexpress;

public class AliExpressRateLimitedException extends RuntimeException {

    public AliExpressRateLimitedException(String message) {
        super(message);
    }
}
