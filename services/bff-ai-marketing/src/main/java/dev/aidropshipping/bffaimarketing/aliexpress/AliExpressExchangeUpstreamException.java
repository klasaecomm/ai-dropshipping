package dev.aidropshipping.bffaimarketing.aliexpress;

import org.springframework.http.HttpStatusCode;

public class AliExpressExchangeUpstreamException extends RuntimeException {

    private final HttpStatusCode statusCode;
    private final Object body;

    public AliExpressExchangeUpstreamException(HttpStatusCode statusCode, Object body, Throwable cause) {
        super("AliExpress Exchange upstream request failed", cause);
        this.statusCode = statusCode;
        this.body = body;
    }

    public HttpStatusCode statusCode() {
        return statusCode;
    }

    public Object body() {
        return body;
    }
}
