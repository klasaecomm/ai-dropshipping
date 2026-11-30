package dev.aidropshipping.bffaimarketing.aliexpress;

import jakarta.validation.ConstraintViolationException;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import lombok.extern.slf4j.Slf4j;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.MethodArgumentNotValidException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.server.ResponseStatusException;
import dev.aidropshipping.bffaimarketing.config.RequestCorrelationFilter;

@Slf4j
@RestControllerAdvice(assignableTypes = AliExpressBffController.class)
class AliExpressBffExceptionHandler {

    private static final List<Map<String, Object>> ADDRESS_CORRECTION_FIELDS = List.of(
            field("shippingAddress.countryIsoCode", "Verify the two-letter country code"),
            field("shippingAddress.province", "Select a province matching the postal code and city"),
            field("shippingAddress.city", "Select a city matching the province and postal code"),
            field("shippingAddress.addressLine1", "Verify the street and building number"),
            field("shippingAddress.zipCode", "Verify the postal code for the selected city"),
            field("shippingAddress.phoneNumber", "Use a phone number with the country prefix")
    );

    @ExceptionHandler(MethodArgumentNotValidException.class)
    @ResponseStatus(HttpStatus.BAD_REQUEST)
    Map<String, Object> handleValidation(MethodArgumentNotValidException exception) {
        List<Map<String, Object>> fields = exception.getBindingResult().getFieldErrors().stream()
                .map(error -> Map.<String, Object>of(
                        "field", error.getField(),
                        "message", error.getDefaultMessage() == null ? "invalid" : error.getDefaultMessage()
                ))
                .toList();
        warn("INVALID_REQUEST", HttpStatus.BAD_REQUEST, exception);
        return error("INVALID_REQUEST", "Request validation failed", Map.of("fields", fields));
    }

    @ExceptionHandler(ConstraintViolationException.class)
    @ResponseStatus(HttpStatus.BAD_REQUEST)
    Map<String, Object> handleConstraintViolation(ConstraintViolationException exception) {
        List<Map<String, Object>> fields = exception.getConstraintViolations().stream()
                .map(violation -> Map.<String, Object>of(
                        "field", violation.getPropertyPath().toString(),
                        "message", violation.getMessage()
                ))
                .toList();
        warn("INVALID_REQUEST", HttpStatus.BAD_REQUEST, exception);
        return error("INVALID_REQUEST", "Request validation failed", Map.of("fields", fields));
    }

    @ExceptionHandler(IllegalArgumentException.class)
    @ResponseStatus(HttpStatus.BAD_REQUEST)
    Map<String, Object> handleIllegalArgument(IllegalArgumentException exception) {
        warn("INVALID_REQUEST", HttpStatus.BAD_REQUEST, exception);
        return error("INVALID_REQUEST", exception.getMessage(), Map.of());
    }

    @ExceptionHandler(AliExpressBffValidationException.class)
    ResponseEntity<Map<String, Object>> handleAliExpressValidation(AliExpressBffValidationException exception) {
        warn("INVALID_ALIEXPRESS_SOURCE", exception.status(), exception);
        return ResponseEntity.status(exception.status()).body(error(
                "INVALID_ALIEXPRESS_SOURCE",
                exception.getMessage(),
                Map.of("field", exception.field())
        ));
    }

    @ExceptionHandler(AliExpressAddressConfidenceException.class)
    ResponseEntity<Map<String, Object>> handleAddressConfidence(AliExpressAddressConfidenceException exception) {
        warn("ALIEXPRESS_ADDRESS_CONFIDENCE_TOO_LOW", HttpStatus.UNPROCESSABLE_ENTITY, exception);
        return ResponseEntity.unprocessableEntity().body(error(
                "ALIEXPRESS_ADDRESS_CONFIDENCE_TOO_LOW",
                exception.getMessage(),
                Map.of(
                        "field", "shippingAddress",
                        "fields", ADDRESS_CORRECTION_FIELDS,
                        "confidence", exception.confidence(),
                        "requiredConfidence", exception.requiredConfidence(),
                        "checks", exception.checks(),
                        "suggestions", exception.suggestions(),
                        "retryable", true
                )
        ));
    }

    @ExceptionHandler(ResponseStatusException.class)
    ResponseEntity<Map<String, Object>> handleResponseStatus(ResponseStatusException exception) {
        HttpStatus status = HttpStatus.resolve(exception.getStatusCode().value());
        HttpStatus resolvedStatus = status == null ? HttpStatus.INTERNAL_SERVER_ERROR : status;
        warn("ALIEXPRESS_ORDER_CONFLICT", resolvedStatus, exception);
        return ResponseEntity.status(exception.getStatusCode()).body(error(
                "ALIEXPRESS_ORDER_CONFLICT",
                exception.getReason() == null ? "AliExpress order request could not be processed" : exception.getReason(),
                Map.of()
        ));
    }

    @ExceptionHandler(AliExpressExchangeUpstreamException.class)
    ResponseEntity<Map<String, Object>> handleUpstream(AliExpressExchangeUpstreamException exception) {
        log.warn(
                "AliExpress upstream request failed errorCode={} upstreamStatus={} exceptionType={}",
                "ALIEXPRESS_UPSTREAM_ERROR",
                exception.statusCode().value(),
                exception.getClass().getSimpleName()
        );
        Map<String, Object> body = new LinkedHashMap<>();
        if (exception.body() instanceof Map<?, ?> upstream) {
            upstream.forEach((key, value) -> body.put(String.valueOf(key), value));
        } else {
            body.put("status", "ALIEXPRESS_UPSTREAM_ERROR");
            body.put("message", exception.getMessage());
            body.put("upstreamBody", exception.body());
        }
        body.putIfAbsent("status", "ALIEXPRESS_UPSTREAM_ERROR");
        body.put("upstreamStatus", exception.statusCode().value());
        body.put("correlationId", RequestCorrelationFilter.currentId());
        return ResponseEntity.status(exception.statusCode()).body(body);
    }

    @ExceptionHandler(Exception.class)
    @ResponseStatus(HttpStatus.INTERNAL_SERVER_ERROR)
    Map<String, Object> handleUnexpected(Exception exception) {
        log.error("Unhandled AliExpress BFF error errorCode=BFF_INTERNAL_ERROR", exception);
        return error(
                "BFF_INTERNAL_ERROR",
                "Unexpected error while processing the AliExpress request",
                Map.of()
        );
    }

    private Map<String, Object> error(String status, String message, Map<String, Object> details) {
        Map<String, Object> response = new LinkedHashMap<>();
        response.put("status", status);
        response.put("message", message == null || message.isBlank() ? "Request could not be processed" : message);
        response.putAll(details);
        response.put("correlationId", RequestCorrelationFilter.currentId());
        return response;
    }

    private void warn(String errorCode, HttpStatus status, Exception exception) {
        log.warn(
                "AliExpress BFF request rejected errorCode={} httpStatus={} exceptionType={}",
                errorCode,
                status.value(),
                exception.getClass().getSimpleName()
        );
    }

    private static Map<String, Object> field(String field, String message) {
        return Map.of("field", field, "message", message);
    }
}
