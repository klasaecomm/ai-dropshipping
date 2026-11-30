package dev.aidropshipping.metaadsexchange.meta.web;

import com.facebook.ads.sdk.APIException;
import jakarta.validation.ConstraintViolationException;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.MethodArgumentNotValidException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import dev.aidropshipping.metaadsexchange.meta.application.MetaAdAccountNotConfiguredException;
import dev.aidropshipping.metaadsexchange.meta.application.MetaAdsCommandPayloadException;
import dev.aidropshipping.metaadsexchange.meta.application.MetaApiErrorClassifier;
import dev.aidropshipping.metaadsexchange.meta.application.MetaApiRateLimitException;
import dev.aidropshipping.metaadsexchange.meta.application.MetaCampaignLaunchRequestNotFoundException;
import dev.aidropshipping.metaadsexchange.meta.application.MetaResourceNotFoundException;
import dev.aidropshipping.metaadsexchange.productcatalog.ProductCatalogNotConfiguredException;
import dev.aidropshipping.metaadsexchange.productcatalog.ProductCatalogNotFoundException;
import dev.aidropshipping.metaadsexchange.web.dto.MetaErrorResponse;

import java.time.Duration;
import java.util.Comparator;
import java.util.stream.Collectors;

@RestControllerAdvice(basePackages = {
        "dev.aidropshipping.metaadsexchange.meta.web",
        "dev.aidropshipping.metaadsexchange.automation.web"
})
class MetaApiExceptionHandler {

    @ExceptionHandler(MetaAdAccountNotConfiguredException.class)
    ResponseEntity<MetaErrorResponse> notConfigured() {
        return ResponseEntity.status(HttpStatus.SERVICE_UNAVAILABLE)
                .body(new MetaErrorResponse("NOT_CONFIGURED", "Missing or inactive Meta account configuration"));
    }

    @ExceptionHandler(MetaCampaignLaunchRequestNotFoundException.class)
    ResponseEntity<MetaErrorResponse> notFound(MetaCampaignLaunchRequestNotFoundException exception) {
        return ResponseEntity.status(HttpStatus.NOT_FOUND)
                .body(new MetaErrorResponse("NOT_FOUND", exception.getMessage()));
    }

    @ExceptionHandler(MetaAdsCommandPayloadException.class)
    ResponseEntity<MetaErrorResponse> invalidCommandPayload(MetaAdsCommandPayloadException exception) {
        return ResponseEntity.badRequest()
                .body(new MetaErrorResponse("INVALID_META_COMMAND_PAYLOAD", exception.getMessage()));
    }

    @ExceptionHandler(MetaResourceNotFoundException.class)
    ResponseEntity<MetaErrorResponse> resourceNotFound(MetaResourceNotFoundException exception) {
        return ResponseEntity.status(HttpStatus.NOT_FOUND)
                .body(new MetaErrorResponse("NOT_FOUND", exception.getMessage()));
    }

    @ExceptionHandler(MetaApiRateLimitException.class)
    ResponseEntity<MetaErrorResponse> metaRateLimited(MetaApiRateLimitException exception) {
        return ResponseEntity.status(HttpStatus.TOO_MANY_REQUESTS)
                .header(HttpHeaders.RETRY_AFTER, retryAfterSeconds(exception.retryAfter()))
                .body(new MetaErrorResponse("META_RATE_LIMITED", exception.getMessage()));
    }

    @ExceptionHandler(ProductCatalogNotConfiguredException.class)
    ResponseEntity<MetaErrorResponse> productCatalogNotConfigured(ProductCatalogNotConfiguredException exception) {
        return ResponseEntity.status(HttpStatus.SERVICE_UNAVAILABLE)
                .body(new MetaErrorResponse("PRODUCT_CATALOG_NOT_CONFIGURED", exception.getMessage()));
    }

    @ExceptionHandler(ProductCatalogNotFoundException.class)
    ResponseEntity<MetaErrorResponse> productCatalogNotFound(ProductCatalogNotFoundException exception) {
        return ResponseEntity.unprocessableEntity()
                .body(new MetaErrorResponse("PRODUCT_NOT_FOUND", exception.getMessage()));
    }

    @ExceptionHandler(MethodArgumentNotValidException.class)
    ResponseEntity<MetaErrorResponse> invalidBody(MethodArgumentNotValidException exception) {
        String details = exception.getBindingResult().getFieldErrors().stream()
                .map(error -> error.getField() + ": " + defaultMessage(error.getDefaultMessage()))
                .sorted()
                .collect(Collectors.joining("; "));
        return invalidValidation(details);
    }

    @ExceptionHandler(ConstraintViolationException.class)
    ResponseEntity<MetaErrorResponse> invalidConstraint(ConstraintViolationException exception) {
        String details = exception.getConstraintViolations().stream()
                .sorted(Comparator.comparing(violation -> violation.getPropertyPath().toString()))
                .map(violation -> violation.getPropertyPath() + ": " + violation.getMessage())
                .collect(Collectors.joining("; "));
        return invalidValidation(details);
    }

    @ExceptionHandler(IllegalArgumentException.class)
    ResponseEntity<MetaErrorResponse> invalidRequest(IllegalArgumentException exception) {
        return ResponseEntity.badRequest()
                .body(new MetaErrorResponse("INVALID_REQUEST", exception.getMessage()));
    }

    @ExceptionHandler(IllegalStateException.class)
    ResponseEntity<MetaErrorResponse> invalidState(IllegalStateException exception) {
        return ResponseEntity.status(HttpStatus.CONFLICT)
                .body(new MetaErrorResponse("INVALID_STATE", exception.getMessage()));
    }

    @ExceptionHandler(APIException.class)
    ResponseEntity<MetaErrorResponse> metaFailed(APIException exception) {
        MetaApiErrorClassifier.MetaApiFailure failure = MetaApiErrorClassifier.classify(exception);
        HttpStatus status = switch (failure.code()) {
            case "META_API_ACCESS_BLOCKED", "META_PERMISSION_MISSING" -> HttpStatus.FORBIDDEN;
            case "META_TOKEN_INVALID" -> HttpStatus.UNAUTHORIZED;
            default -> HttpStatus.BAD_GATEWAY;
        };
        return ResponseEntity.status(status)
                .body(new MetaErrorResponse(failure.code(), failure.advice()));
    }

    private static String retryAfterSeconds(Duration retryAfter) {
        if (retryAfter == null || retryAfter.isNegative() || retryAfter.isZero()) {
            return "1";
        }
        return String.valueOf(Math.max(1, retryAfter.toSeconds()));
    }

    private static ResponseEntity<MetaErrorResponse> invalidValidation(String details) {
        String message = details == null || details.isBlank()
                ? "Request validation failed"
                : "Request validation failed: " + details;
        return ResponseEntity.badRequest()
                .body(new MetaErrorResponse("INVALID_REQUEST", message));
    }

    private static String defaultMessage(String message) {
        return message == null || message.isBlank() ? "invalid" : message;
    }
}
