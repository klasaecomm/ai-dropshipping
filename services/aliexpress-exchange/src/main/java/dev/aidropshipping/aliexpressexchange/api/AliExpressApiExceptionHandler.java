package dev.aidropshipping.aliexpressexchange.api;

import jakarta.validation.ConstraintViolationException;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import lombok.extern.slf4j.Slf4j;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.MethodArgumentNotValidException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import dev.aidropshipping.aliexpressexchange.config.RequestCorrelationFilter;
import dev.aidropshipping.aliexpressexchange.domain.service.AliExpressProductSourceValidationException;
import dev.aidropshipping.aliexpressexchange.domain.service.AliExpressSourceSelectionException;
import dev.aidropshipping.aliexpressexchange.domain.service.MissingProductAliExpressMappingException;
import dev.aidropshipping.aliexpressexchange.domain.model.AliExpressOrderConflictException;
import dev.aidropshipping.aliexpressexchange.domain.model.AliExpressSourceRejectedException;
import dev.aidropshipping.aliexpressexchange.infrastructure.aliexpress.AliExpressAddressResolutionException;
import dev.aidropshipping.aliexpressexchange.infrastructure.aliexpress.AliExpressApiException;
import dev.aidropshipping.aliexpressexchange.infrastructure.aliexpress.AliExpressDeliveryAddressRejectedException;
import dev.aidropshipping.aliexpressexchange.infrastructure.aliexpress.AliExpressRateLimitedException;
import dev.aidropshipping.aliexpressexchange.productcatalog.ProductCatalogValidationException;

@Slf4j
@RestControllerAdvice(assignableTypes = AliExpressDropshippingController.class)
class AliExpressApiExceptionHandler {

    @ExceptionHandler(AliExpressOAuthStateException.class)
    @ResponseStatus(HttpStatus.BAD_REQUEST)
    Map<String,Object> handleOAuthState(AliExpressOAuthStateException exception) {
        return rejected("INVALID_OAUTH_STATE",exception.getMessage(),HttpStatus.BAD_REQUEST,exception,Map.of());
    }

    @ExceptionHandler(MethodArgumentNotValidException.class)
    @ResponseStatus(HttpStatus.BAD_REQUEST)
    Map<String, Object> handleValidation(MethodArgumentNotValidException exception) {
        List<Map<String, Object>> fields = exception.getBindingResult().getFieldErrors().stream()
                .map(error -> Map.<String, Object>of(
                        "field", error.getField(),
                        "message", error.getDefaultMessage() == null ? "invalid" : error.getDefaultMessage()
                ))
                .toList();
        return rejected("INVALID_REQUEST", "Request validation failed", HttpStatus.BAD_REQUEST, exception, Map.of("fields", fields));
    }

    @ExceptionHandler(AliExpressDeliveryAddressRejectedException.class)
    @ResponseStatus(HttpStatus.UNPROCESSABLE_ENTITY)
    Map<String, Object> handleDeliveryAddressRejected(AliExpressDeliveryAddressRejectedException exception) {
        return rejected(
                "ALIEXPRESS_ADDRESS_REJECTED",
                "AliExpress rejected the delivery address; correct the highlighted fields and retry",
                HttpStatus.UNPROCESSABLE_ENTITY,
                exception,
                Map.of(
                        "retryable", true,
                        "submissionState", "KNOWN_REJECTED",
                        "upstreamMessage", exception.getMessage(),
                        "fields", List.of(
                                field("shippingAddress.countryIsoCode", "verify the ISO-2 country code"),
                                field("shippingAddress.province", "choose a region accepted by AliExpress"),
                                field("shippingAddress.city", "choose a city accepted by AliExpress"),
                                field("shippingAddress.addressLine1", "verify the street and building number"),
                                field("shippingAddress.zipCode", "verify the postal code for this city"),
                                field("shippingAddress.phoneNumber", "use a valid phone number with country prefix")
                        )
                )
        );
    }

    @ExceptionHandler(AliExpressSourceRejectedException.class)
    @ResponseStatus(HttpStatus.UNPROCESSABLE_ENTITY)
    Map<String, Object> handleSourceRejected(AliExpressSourceRejectedException exception) {
        return rejected(
                "ALIEXPRESS_SOURCE_REJECTED",
                exception.getMessage(),
                HttpStatus.UNPROCESSABLE_ENTITY,
                exception,
                Map.of("submissionState", "KNOWN_REJECTED", "retryable", true)
        );
    }

    @ExceptionHandler(AliExpressOrderConflictException.class)
    @ResponseStatus(HttpStatus.CONFLICT)
    Map<String, Object> handleOrderConflict(AliExpressOrderConflictException exception) {
        return rejected(
                "ALIEXPRESS_ORDER_RECONCILIATION_REQUIRED",
                exception.getMessage(),
                HttpStatus.CONFLICT,
                exception,
                Map.of("submissionState", "UNKNOWN", "retryable", false)
        );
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
        return rejected("INVALID_REQUEST", "Request validation failed", HttpStatus.BAD_REQUEST, exception, Map.of("fields", fields));
    }

    @ExceptionHandler(MissingProductAliExpressMappingException.class)
    @ResponseStatus(HttpStatus.NOT_FOUND)
    Map<String, Object> handleMissingMapping(MissingProductAliExpressMappingException exception) {
        return rejected("PRODUCT_MAPPING_NOT_FOUND", exception.getMessage(), HttpStatus.NOT_FOUND, exception, Map.of());
    }

    @ExceptionHandler({IllegalArgumentException.class, AliExpressSourceSelectionException.class})
    @ResponseStatus(HttpStatus.BAD_REQUEST)
    Map<String, Object> handleInvalidSourcing(RuntimeException exception) {
        return rejected("INVALID_PRODUCT_SOURCING", exception.getMessage(), HttpStatus.BAD_REQUEST, exception, Map.of());
    }

    @ExceptionHandler(AliExpressProductSourceValidationException.class)
    @ResponseStatus(HttpStatus.UNPROCESSABLE_ENTITY)
    Map<String, Object> handleInvalidProductSource(AliExpressProductSourceValidationException exception) {
        return rejected(
                "INVALID_ALIEXPRESS_SOURCE",
                exception.getMessage(),
                HttpStatus.UNPROCESSABLE_ENTITY,
                exception,
                Map.of("field", exception.field())
        );
    }

    @ExceptionHandler(ProductCatalogValidationException.class)
    @ResponseStatus(HttpStatus.UNPROCESSABLE_ENTITY)
    Map<String, Object> handleProductCatalogValidation(ProductCatalogValidationException exception) {
        log.warn("aliexpress_request stage=rejected reason=product_catalog_validation field={}", exception.field());
        return rejected(
                "PRODUCT_CATALOG_VALIDATION_FAILED",
                exception.getMessage(),
                HttpStatus.UNPROCESSABLE_ENTITY,
                exception,
                Map.of("field", exception.field())
        );
    }

    @ExceptionHandler(AliExpressAddressResolutionException.class)
    @ResponseStatus(HttpStatus.UNPROCESSABLE_ENTITY)
    Map<String, Object> handleAddressResolution(AliExpressAddressResolutionException exception) {
        log.warn("aliexpress_request stage=rejected reason=address_resolution countryIsoCode={}", exception.countryIsoCode());
        return rejected(
                "ALIEXPRESS_ADDRESS_NOT_FOUND",
                exception.getMessage(),
                HttpStatus.UNPROCESSABLE_ENTITY,
                exception,
                Map.of(
                        "countryIsoCode", exception.countryIsoCode(),
                        "province", exception.province() == null ? "" : exception.province(),
                        "city", exception.city() == null ? "" : exception.city(),
                        "fields", List.of(
                                Map.of("field", "shippingAddress.province", "message", "choose a province from AliExpress address suggestions"),
                                Map.of("field", "shippingAddress.city", "message", "choose a city from AliExpress address suggestions")
                        )
                )
        );
    }

    @ExceptionHandler(AliExpressApiException.class)
    @ResponseStatus(HttpStatus.BAD_GATEWAY)
    Map<String, Object> handleAliExpressApi(AliExpressApiException exception) {
        log.error("aliexpress_request stage=failed reason=upstream errorType={}", exception.getClass().getSimpleName());
        return rejected("ALIEXPRESS_UPSTREAM_ERROR", exception.getMessage(), HttpStatus.BAD_GATEWAY, exception, Map.of());
    }

    @ExceptionHandler(AliExpressRateLimitedException.class)
    @ResponseStatus(HttpStatus.TOO_MANY_REQUESTS)
    Map<String, Object> handleAliExpressRateLimited(AliExpressRateLimitedException exception) {
        log.warn("aliexpress_request stage=rejected reason=rate_limited");
        return rejected("ALIEXPRESS_RATE_LIMITED", exception.getMessage(), HttpStatus.TOO_MANY_REQUESTS, exception, Map.of());
    }

    @ExceptionHandler(Exception.class)
    @ResponseStatus(HttpStatus.INTERNAL_SERVER_ERROR)
    Map<String, Object> handleUnexpected(Exception exception) {
        log.error("Unhandled AliExpress API error errorCode=ALIEXPRESS_INTERNAL_ERROR", exception);
        return error("ALIEXPRESS_INTERNAL_ERROR", "Unexpected error while processing the AliExpress request", Map.of());
    }

    private Map<String, Object> rejected(
            String status,
            String message,
            HttpStatus httpStatus,
            Exception exception,
            Map<String, Object> details
    ) {
        log.warn(
                "AliExpress API request rejected errorCode={} httpStatus={} exceptionType={}",
                status,
                httpStatus.value(),
                exception.getClass().getSimpleName()
        );
        return error(status, message, details);
    }

    private Map<String, Object> error(String status, String message, Map<String, Object> details) {
        Map<String, Object> response = new LinkedHashMap<>();
        response.put("status", status);
        response.put("message", message == null || message.isBlank() ? "Request could not be processed" : message);
        response.putAll(details);
        response.put("correlationId", RequestCorrelationFilter.currentId());
        return response;
    }

    private Map<String, Object> field(String name, String message) {
        return Map.of("field", name, "message", message);
    }
}
