package dev.aidropshipping.bffaimarketing.meta;

import java.util.Map;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.server.ResponseStatusException;

@RestControllerAdvice
class MetaAdsExchangeExceptionHandler {

    @ExceptionHandler(MetaAdsExchangeUpstreamException.class)
    ResponseEntity<Object> handleUpstreamException(MetaAdsExchangeUpstreamException exception) {
        return ResponseEntity
                .status(exception.statusCode())
                .body(exception.body());
    }

    @ExceptionHandler(ResponseStatusException.class)
    ResponseEntity<Object> handleResponseStatusException(ResponseStatusException exception) {
        return ResponseEntity
                .status(exception.getStatusCode())
                .body(Map.of(
                        "status", "INVALID_REQUEST",
                        "message", exception.getReason() == null ? "Invalid request" : exception.getReason()));
    }
}
