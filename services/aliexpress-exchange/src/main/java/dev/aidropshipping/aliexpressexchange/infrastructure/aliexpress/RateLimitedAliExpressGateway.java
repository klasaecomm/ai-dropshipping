package dev.aidropshipping.aliexpressexchange.infrastructure.aliexpress;

import com.fasterxml.jackson.databind.JsonNode;
import io.github.bucket4j.Bucket;
import java.time.Duration;
import java.util.Map;

class RateLimitedAliExpressGateway implements AliExpressGateway {

    private final AliExpressGateway delegate;
    private final Bucket bucket;
    private final Duration maxWait;

    RateLimitedAliExpressGateway(AliExpressGateway delegate, Bucket bucket) {
        this(delegate, bucket, Duration.ZERO);
    }

    RateLimitedAliExpressGateway(AliExpressGateway delegate, Bucket bucket, Duration maxWait) {
        this.delegate = delegate;
        this.bucket = bucket;
        this.maxWait = maxWait;
    }

    @Override
    public JsonNode execute(String method, Map<String, ?> businessParams) {
        consume();
        return delegate.execute(method, businessParams);
    }

    @Override
    public JsonNode imageSearch(byte[] imageBytes, int productCount, String shipTo) {
        consume();
        return delegate.imageSearch(imageBytes, productCount, shipTo);
    }

    @Override
    public JsonNode imageSearch(byte[] imageBytes, int productCount, String shipTo, String sort) {
        consume();
        return delegate.imageSearch(imageBytes, productCount, shipTo, sort);
    }

    @Override
    public JsonNode textSearch(Map<String, String> params) {
        consume();
        return delegate.textSearch(params);
    }

    private void consume() {
        boolean consumed;
        try {
            consumed = maxWait.isZero()
                    ? bucket.tryConsume(1)
                    : bucket.asBlocking().tryConsume(1, maxWait);
        } catch (InterruptedException exception) {
            Thread.currentThread().interrupt();
            throw new AliExpressRateLimitedException("Interrupted while waiting for AliExpress API rate limit");
        }
        if (!consumed) {
            throw new AliExpressRateLimitedException("AliExpress API rate limit exceeded");
        }
    }
}
