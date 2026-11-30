package dev.aidropshipping.metaadsexchange.meta.application;

import java.time.Duration;
import java.util.UUID;

public class MetaApiRateLimitException extends RuntimeException {

    private final UUID accountId;
    private final String operation;
    private final Duration retryAfter;
    private final boolean refusedBeforeDispatch;

    public MetaApiRateLimitException(UUID accountId, String operation, Duration retryAfter, String message) {
        this(accountId, operation, retryAfter, message, null, false);
    }

    public MetaApiRateLimitException(UUID accountId, String operation, Duration retryAfter, String message, Throwable cause) {
        this(accountId, operation, retryAfter, message, cause, false);
    }

    private MetaApiRateLimitException(UUID accountId, String operation, Duration retryAfter, String message, Throwable cause,
                                      boolean refusedBeforeDispatch) {
        super(message, cause);
        this.accountId = accountId;
        this.operation = operation;
        this.retryAfter = retryAfter;
        this.refusedBeforeDispatch = refusedBeforeDispatch;
    }

    /** The local limiter refused the call, so this request was never handed to Meta. */
    public static MetaApiRateLimitException refusedLocally(UUID accountId, String operation, Duration retryAfter, String message) {
        return new MetaApiRateLimitException(accountId, operation, retryAfter, message, null, true);
    }

    public UUID accountId() {
        return accountId;
    }

    public String operation() {
        return operation;
    }

    public Duration retryAfter() {
        return retryAfter;
    }

    /** True only for a local refusal: Meta did not receive this request, so its outcome is known (nothing happened). */
    public boolean refusedBeforeDispatch() {
        return refusedBeforeDispatch;
    }
}
