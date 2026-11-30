package dev.aidropshipping.bffaimarketing.stripe;

import jakarta.validation.ConstraintViolationException;
import java.util.LinkedHashMap;
import java.util.Map;
import lombok.extern.slf4j.Slf4j;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import dev.aidropshipping.bffaimarketing.aliexpress.AliExpressExchangeUpstreamException;
import dev.aidropshipping.bffaimarketing.config.RequestCorrelationFilter;

@Slf4j
@RestControllerAdvice(assignableTypes = StripeWebhookController.class)
class StripeWebhookExceptionHandler {

    @ExceptionHandler(StripeWebhookSignatureException.class)
    @ResponseStatus(HttpStatus.BAD_REQUEST)
    Map<String, Object> handleSignature(StripeWebhookSignatureException exception) {
        return rejected("INVALID_STRIPE_SIGNATURE", exception, HttpStatus.BAD_REQUEST);
    }

    @ExceptionHandler(StripeWebhookValidationException.class)
    @ResponseStatus(HttpStatus.UNPROCESSABLE_ENTITY)
    Map<String, Object> handleValidation(StripeWebhookValidationException exception) {
        return rejected("INVALID_STRIPE_WEBHOOK", exception, HttpStatus.UNPROCESSABLE_ENTITY);
    }

    @ExceptionHandler(StripeFulfillmentNotFoundException.class)
    @ResponseStatus(HttpStatus.NOT_FOUND)
    Map<String, Object> handleFulfillmentNotFound(StripeFulfillmentNotFoundException exception) {
        return rejected("STRIPE_FULFILLMENT_NOT_FOUND", exception, HttpStatus.NOT_FOUND);
    }

    @ExceptionHandler(ConstraintViolationException.class)
    @ResponseStatus(HttpStatus.BAD_REQUEST)
    Map<String, Object> handleConstraintViolation(ConstraintViolationException exception) {
        return rejected("INVALID_REQUEST", exception, HttpStatus.BAD_REQUEST);
    }

    @ExceptionHandler(StripeWebhookConfigurationException.class)
    @ResponseStatus(HttpStatus.INTERNAL_SERVER_ERROR)
    Map<String, Object> handleConfiguration(StripeWebhookConfigurationException exception) {
        log.error("Stripe webhook configuration error errorCode=STRIPE_WEBHOOK_NOT_CONFIGURED");
        return error("STRIPE_WEBHOOK_NOT_CONFIGURED", exception.getMessage(), Map.of());
    }

    @ExceptionHandler(AliExpressExchangeUpstreamException.class)
    @ResponseStatus(HttpStatus.BAD_GATEWAY)
    Map<String, Object> handleAliExpressUpstream(AliExpressExchangeUpstreamException exception) {
        log.warn(
                "Stripe fulfillment failed errorCode=ALIEXPRESS_FULFILLMENT_FAILED upstreamStatus={}",
                exception.statusCode().value()
        );
        Map<String, Object> details = new LinkedHashMap<>();
        details.put("upstreamStatus", exception.statusCode().value());
        details.put("upstreamBody", exception.body());
        return error(
                "ALIEXPRESS_FULFILLMENT_FAILED",
                exception.getMessage(),
                details
        );
    }

    @ExceptionHandler(Exception.class)
    @ResponseStatus(HttpStatus.INTERNAL_SERVER_ERROR)
    Map<String, Object> handleUnexpected(Exception exception) {
        log.error("Unhandled Stripe webhook error errorCode=STRIPE_WEBHOOK_INTERNAL_ERROR", exception);
        return error("STRIPE_WEBHOOK_INTERNAL_ERROR", "Unexpected Stripe webhook error", Map.of());
    }

    private Map<String, Object> rejected(String status, Exception exception, HttpStatus httpStatus) {
        log.warn(
                "Stripe webhook rejected errorCode={} httpStatus={} exceptionType={}",
                status,
                httpStatus.value(),
                exception.getClass().getSimpleName()
        );
        return error(status, exception.getMessage(), Map.of());
    }

    private Map<String, Object> error(String status, String message, Map<String, Object> details) {
        Map<String, Object> response = new LinkedHashMap<>();
        response.put("status", status);
        response.put("message", message == null || message.isBlank() ? "Request could not be processed" : message);
        response.putAll(details);
        response.put("correlationId", RequestCorrelationFilter.currentId());
        return response;
    }
}
