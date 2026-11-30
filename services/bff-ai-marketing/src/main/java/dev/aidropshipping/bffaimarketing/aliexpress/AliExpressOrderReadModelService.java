package dev.aidropshipping.bffaimarketing.aliexpress;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Instant;
import java.time.format.DateTimeParseException;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.core.ParameterizedTypeReference;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.data.domain.PageRequest;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;
import dev.aidropshipping.bffaimarketing.config.AliExpressOrderCacheProperties;

@Service
@RequiredArgsConstructor
@Slf4j
class AliExpressOrderReadModelService {

    private static final ParameterizedTypeReference<Map<String, Object>> MAP_RESPONSE =
            new ParameterizedTypeReference<>() {
            };
    private static final TypeReference<Map<String, Object>> RAW_RESPONSE =
            new TypeReference<>() {
            };
    private static final int DEFAULT_LIMIT = 50;
    private static final int MAX_LIMIT = 200;

    private final AliExpressExchangeClient client;
    private final AliExpressOrderRepository repository;
    private final AliExpressOrderIdempotencyRepository idempotencyRepository;
    private final AliExpressOrderMapper mapper;
    private final AliExpressOrderCacheProperties cacheProperties;
    private final AliExpressShippingAddressValidationService addressValidationService;
    private final AliExpressOrderAttemptAuditService attemptAuditService;
    private final AliExpressProductFulfillmentEventService fulfillmentEventService;
    private final ObjectMapper objectMapper = new ObjectMapper();

    Map<String, Object> placeOrder(
            String authorization,
            String idempotencyKeyHeader,
            AliExpressBffController.PlaceOrderRequest request
    ) {
        String idempotencyKey = resolveIdempotencyKey(idempotencyKeyHeader, request);
        if (idempotencyKey == null) {
            throw new ResponseStatusException(
                    HttpStatus.BAD_REQUEST,
                    "Idempotency-Key, body idempotencyKey or externalOrderId is required"
            );
        }
        String externalOrderId = resolveExternalOrderId(idempotencyKey, request);
        String requestFingerprint = fingerprint(request, externalOrderId);
        log.info(
                "AliExpress order accepted by BFF externalOrderId={} lineCount={} idempotent={}",
                externalOrderId,
                request.lines().size(),
                idempotencyKey != null
        );
        Map<String, Object> existing = existingIdempotentResponse(idempotencyKey, requestFingerprint);
        if (existing != null) {
            log.info("AliExpress order idempotent replay externalOrderId={}", externalOrderId);
            return existing;
        }

        List<UUID> fulfillmentEventIds = fulfillmentEventService.start(externalOrderId, request.lines());
        try {
            return placeNewOrder(
                    authorization,
                    idempotencyKey,
                    request,
                    externalOrderId,
                    requestFingerprint,
                    fulfillmentEventIds
            );
        } catch (RuntimeException exception) {
            try {
                fulfillmentEventService.failed(fulfillmentEventIds, exception);
            } catch (RuntimeException auditException) {
                log.error(
                        "Could not persist AliExpress product fulfillment failure externalOrderId={} exceptionType={}",
                        externalOrderId,
                        auditException.getClass().getSimpleName(),
                        auditException
                );
            }
            throw exception;
        }
    }

    private Map<String, Object> placeNewOrder(
            String authorization,
            String idempotencyKey,
            AliExpressBffController.PlaceOrderRequest request,
            String externalOrderId,
            String requestFingerprint,
            List<UUID> fulfillmentEventIds
    ) {
        request = withShippingAddress(request, addressValidationService.validateAndEnrich(request.shippingAddress()));
        fulfillmentEventService.stage(fulfillmentEventIds, "ALIEXPRESS_SUBMISSION");

        if (idempotencyKey != null) {
            Map<String, Object> existing;
            existing = reserveIdempotencyKey(idempotencyKey, externalOrderId, requestFingerprint);
            if (existing != null) {
                fulfillmentEventService.accepted(fulfillmentEventIds, existing);
                return existing;
            }
        }

        Map<String, Object> upstreamPayload = request.toUpstreamPayload();
        upstreamPayload.put("externalOrderId", externalOrderId);
        UUID attemptId = attemptAuditService.start(externalOrderId, idempotencyKey, upstreamPayload);
        Map<String, Object> upstreamResponse;
        try {
            log.info("Sending AliExpress order to exchange externalOrderId={} attemptId={}", externalOrderId, attemptId);
            upstreamResponse = client.post(
                    authorization,
                    "/api/aliexpress/orders",
                    upstreamPayload,
                    MAP_RESPONSE
            );
            attemptAuditService.succeeded(attemptId, upstreamResponse);
            log.info("AliExpress exchange accepted order externalOrderId={} attemptId={}", externalOrderId, attemptId);
        } catch (RuntimeException exception) {
            attemptAuditService.failed(attemptId, exception);
            releaseIdempotencyAfterProvenRejection(idempotencyKey, requestFingerprint, exception);
            log.warn(
                    "AliExpress exchange order failed externalOrderId={} attemptId={} exceptionType={}",
                    externalOrderId,
                    attemptId,
                    exception.getClass().getSimpleName()
            );
            throw exception;
        }

        String aliExpressOrderId = stringValue(upstreamResponse.get("aliExpressOrderId"));
        if (aliExpressOrderId == null || aliExpressOrderId.isBlank()) {
            completeIdempotency(idempotencyKey, externalOrderId, null, upstreamResponse);
            fulfillmentEventService.missingOrderId(fulfillmentEventIds, upstreamResponse);
            return upstreamResponse;
        }

        Instant now = Instant.now();
        String rawPlaceOrderResponse = json(upstreamResponse);
        for (AliExpressBffController.OrderLineRequest line : request.lines()) {
            AliExpressOrderEntity entity = new AliExpressOrderEntity();
            entity.setId(UUID.randomUUID());
            entity.setAliExpressOrderId(aliExpressOrderId);
            entity.setExternalOrderId(externalOrderId);
            entity.setLocalProductId(line.localProductId().trim());
            entity.setQuantity(line.quantity());
            entity.setStatus(stringValue(upstreamResponse.get("status")));
            entity.setStatusUpdatedAt(entity.getStatus() == null ? null : now);
            entity.setShippingFullName(request.shippingAddress().fullName().trim());
            entity.setShippingPhoneNumber(request.shippingAddress().phoneNumber().trim());
            entity.setShippingEmail(trimToNull(request.shippingAddress().email()));
            entity.setShippingCountryIsoCode(request.shippingAddress().countryIsoCode().trim());
            entity.setShippingProvince(trimToNull(request.shippingAddress().province()));
            entity.setShippingCity(request.shippingAddress().city().trim());
            entity.setShippingAddressLine1(request.shippingAddress().addressLine1().trim());
            entity.setShippingAddressLine2(trimToNull(request.shippingAddress().addressLine2()));
            entity.setShippingZipCode(request.shippingAddress().zipCode().trim());
            entity.setLogisticsServiceName(trimToNull(request.logisticsServiceName()));
            entity.setCreatedAt(now);
            entity.setUpdatedAt(now);
            entity.setTotalAmountValue(totalAmountValue(upstreamResponse));
            entity.setTotalAmountCurrency(totalAmountCurrency(upstreamResponse));
            entity.setRawPlaceOrderResponse(rawPlaceOrderResponse);
            repository.save(entity);
        }
        completeIdempotency(idempotencyKey, externalOrderId, aliExpressOrderId, upstreamResponse);
        log.info(
                "AliExpress order persisted by BFF externalOrderId={} aliExpressOrderId={} lineCount={}",
                externalOrderId,
                aliExpressOrderId,
                request.lines().size()
        );
        fulfillmentEventService.accepted(fulfillmentEventIds, upstreamResponse);

        return upstreamResponse;
    }

    private AliExpressBffController.PlaceOrderRequest withShippingAddress(
            AliExpressBffController.PlaceOrderRequest request,
            AliExpressBffController.CustomerShippingAddressRequest shippingAddress
    ) {
        return new AliExpressBffController.PlaceOrderRequest(
                request.externalOrderId(),
                request.idempotencyKey(),
                shippingAddress,
                request.lines(),
                request.logisticsServiceName()
        );
    }

    private Map<String, Object> existingIdempotentResponse(String idempotencyKey, String requestFingerprint) {
        return idempotencyRepository.findById(idempotencyKey)
                .map(existing -> existingIdempotentResponse(existing, requestFingerprint))
                .orElse(null);
    }

    private Map<String, Object> existingIdempotentResponse(
            AliExpressOrderIdempotencyEntity existing,
            String requestFingerprint
    ) {
        if (!requestFingerprint.equals(existing.getRequestFingerprint())) {
            throw new ResponseStatusException(
                    HttpStatus.CONFLICT,
                    "Order identity was already used with a different AliExpress order request"
            );
        }
        if (existing.getRawResponse() == null || existing.getRawResponse().isBlank()) {
            Map<String, Object> recovered = attemptAuditService.successfulResponse(existing.getIdempotencyKey())
                    .orElse(null);
            if (recovered != null) {
                String recoveredOrderId = stringValue(recovered.get("aliExpressOrderId"));
                completeIdempotency(
                        existing.getIdempotencyKey(),
                        existing.getExternalOrderId(),
                        recoveredOrderId,
                        recovered
                );
                log.warn(
                        "Recovered incomplete AliExpress idempotency record from successful upstream attempt externalOrderId={} aliExpressOrderId={}",
                        existing.getExternalOrderId(),
                        recoveredOrderId
                );
                return recovered;
            }
            if (attemptAuditService.latestAttemptProvesCatalogRejection(existing.getIdempotencyKey())) {
                // The retired catalog check runs before the exchange reserves or
                // submits an order. A previous 422 here cannot hide an AliExpress purchase.
                idempotencyRepository.delete(existing);
                idempotencyRepository.flush();
                log.info("Released stale BFF idempotency reservation after catalog rejection");
                return null;
            }
            throw new ResponseStatusException(
                    HttpStatus.CONFLICT,
                    "AliExpress order request with this identity is still being processed or requires reconciliation"
            );
        }
        return readResponse(existing.getRawResponse());
    }

    private Map<String, Object> reserveIdempotencyKey(String idempotencyKey, String externalOrderId, String requestFingerprint) {
        Instant now = Instant.now();
        AliExpressOrderIdempotencyEntity entity = new AliExpressOrderIdempotencyEntity();
        entity.setIdempotencyKey(idempotencyKey);
        entity.setExternalOrderId(externalOrderId);
        entity.setRequestFingerprint(requestFingerprint);
        entity.setCreatedAt(now);
        entity.setUpdatedAt(now);
        try {
            idempotencyRepository.saveAndFlush(entity);
            return null;
        } catch (DataIntegrityViolationException exception) {
            Map<String, Object> existing = existingIdempotentResponse(idempotencyKey, requestFingerprint);
            if (existing != null) {
                return existing;
            }
            existing = idempotencyRepository.findByExternalOrderId(externalOrderId)
                    .map(conflicting -> existingIdempotentResponse(conflicting, requestFingerprint))
                    .orElse(null);
            if (existing != null) {
                return existing;
            }
            throw exception;
        }
    }

    private void completeIdempotency(
            String idempotencyKey,
            String externalOrderId,
            String aliExpressOrderId,
            Map<String, Object> upstreamResponse
    ) {
        if (idempotencyKey == null) {
            return;
        }
        idempotencyRepository.findById(idempotencyKey).ifPresent(entity -> {
            entity.setExternalOrderId(externalOrderId);
            entity.setAliExpressOrderId(aliExpressOrderId);
            entity.setRawResponse(json(upstreamResponse));
            entity.setUpdatedAt(Instant.now());
            idempotencyRepository.save(entity);
        });
    }

    private void releaseIdempotencyAfterProvenRejection(
            String idempotencyKey,
            String requestFingerprint,
            RuntimeException exception
    ) {
        if (idempotencyKey == null || !(exception instanceof AliExpressExchangeUpstreamException upstreamException)) {
            return;
        }
        if (!(upstreamException.body() instanceof Map<?, ?> body)) {
            return;
        }
        boolean definitelyNotSubmitted = "KNOWN_REJECTED".equals(body.get("submissionState"))
                || (upstreamException.statusCode().value() == 422
                    && "PRODUCT_CATALOG_VALIDATION_FAILED".equals(body.get("status")));
        if (!definitelyNotSubmitted) {
            return;
        }
        idempotencyRepository.findById(idempotencyKey)
                .filter(entity -> requestFingerprint.equals(entity.getRequestFingerprint()))
                .filter(entity -> entity.getRawResponse() == null || entity.getRawResponse().isBlank())
                .ifPresent(idempotencyRepository::delete);
        log.info("Released BFF idempotency reservation after exchange proved rejection");
    }

    @Transactional
    AliExpressProductOrdersResponse ordersForProduct(
            String authorization,
            String localProductId,
            String status,
            Integer limit,
            String cursor
    ) {
        int pageSize = normalizeLimit(limit);
        Instant cursorInstant = parseCursor(cursor);
        List<AliExpressOrderEntity> orders = findOrders(localProductId, trimToNull(status), cursorInstant, pageSize);
        Instant now = Instant.now();
        orders.forEach(order -> refreshIfStale(authorization, order, now));

        return new AliExpressProductOrdersResponse(
                localProductId,
                orders.stream()
                        .map(mapper::toResponse)
                        .toList()
        );
    }

    private List<AliExpressOrderEntity> findOrders(
            String localProductId,
            String status,
            Instant cursor,
            int limit
    ) {
        PageRequest pageable = PageRequest.of(0, limit);
        if (status != null && cursor != null) {
            return repository.findByLocalProductIdAndStatusAndCreatedAtLessThanOrderByCreatedAtDesc(
                    localProductId,
                    status,
                    cursor,
                    pageable
            );
        }
        if (status != null) {
            return repository.findByLocalProductIdAndStatusOrderByCreatedAtDesc(localProductId, status, pageable);
        }
        if (cursor != null) {
            return repository.findByLocalProductIdAndCreatedAtLessThanOrderByCreatedAtDesc(localProductId, cursor, pageable);
        }
        return repository.findByLocalProductIdOrderByCreatedAtDesc(localProductId, pageable);
    }

    Map<String, Object> tracking(String authorization, String aliExpressOrderId) {
        List<String> countries = repository.findByAliExpressOrderId(aliExpressOrderId).stream()
                .map(AliExpressOrderEntity::getShippingCountryIsoCode)
                .filter(java.util.Objects::nonNull)
                .map(this::trackingCountry)
                .distinct()
                .toList();
        if (countries.size() > 1) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Saved order addresses disagree on the tracking destination country");
        }
        return client.get(authorization, trackingPath(aliExpressOrderId, countries.isEmpty() ? null : countries.getFirst()), MAP_RESPONSE);
    }

    private String trackingPath(String aliExpressOrderId, String countryIsoCode) {
        String path = "/api/aliexpress/orders/%s/tracking".formatted(
                java.net.URLEncoder.encode(aliExpressOrderId, StandardCharsets.UTF_8));
        return countryIsoCode == null ? path : path + "?countryIsoCode=" + trackingCountry(countryIsoCode);
    }

    private String trackingCountry(String countryIsoCode) {
        String country = countryIsoCode.trim().toUpperCase(java.util.Locale.ROOT);
        if (!java.util.Set.of(java.util.Locale.getISOCountries()).contains(country)) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Saved order address has an invalid tracking destination country");
        }
        return country;
    }

    private void refreshIfStale(String authorization, AliExpressOrderEntity order, Instant now) {
        if (isFresh(order.getStatusUpdatedAt(), now) && isFresh(order.getTrackingUpdatedAt(), now)) {
            return;
        }

        boolean changed = false;
        if (!isFresh(order.getStatusUpdatedAt(), now)) {
            changed |= refreshStatus(authorization, order, now);
        }
        if (!isFresh(order.getTrackingUpdatedAt(), now)) {
            changed |= refreshTracking(authorization, order, now);
        }
        if (changed) {
            order.setUpdatedAt(now);
            repository.save(order);
        }
    }

    private boolean refreshStatus(String authorization, AliExpressOrderEntity order, Instant now) {
        try {
            Map<String, Object> response = client.get(
                    authorization,
                    "/api/aliexpress/orders/%s/status".formatted(order.getAliExpressOrderId()),
                    MAP_RESPONSE
            );
            String status = stringValue(response.get("status"));
            if (status != null) {
                order.setStatus(status);
                order.setStatusUpdatedAt(now);
                order.setRawStatusResponse(json(response));
                return true;
            }
        } catch (RuntimeException ignored) {
            // Keep returning the cached snapshot when AliExpress is slow or unavailable.
        }
        return false;
    }

    private boolean refreshTracking(String authorization, AliExpressOrderEntity order, Instant now) {
        try {
            Map<String, Object> response = client.get(
                    authorization,
                    trackingPath(order.getAliExpressOrderId(), order.getShippingCountryIsoCode()),
                    MAP_RESPONSE
            );
            String trackingNumber = stringValue(response.get("trackingNumber"));
            String statusDescription = stringValue(response.get("statusDescription"));
            if (trackingNumber != null || statusDescription != null) {
                order.setTrackingNumber(trackingNumber);
                order.setTrackingStatusDescription(statusDescription);
                order.setTrackingUpdatedAt(now);
                order.setRawTrackingResponse(json(response));
                return true;
            }
        } catch (RuntimeException ignored) {
            // Keep returning the cached snapshot when tracking is not available yet.
        }
        return false;
    }

    private boolean isFresh(Instant timestamp, Instant now) {
        return timestamp != null && timestamp.plus(cacheProperties.cacheTtl()).isAfter(now);
    }

    private String resolveIdempotencyKey(
            String idempotencyKeyHeader,
            AliExpressBffController.PlaceOrderRequest request
    ) {
        String headerKey = trimToNull(idempotencyKeyHeader);
        if (headerKey != null) {
            return headerKey;
        }
        String bodyKey = trimToNull(request.idempotencyKey());
        if (bodyKey != null) {
            return bodyKey;
        }
        return trimToNull(request.externalOrderId());
    }

    private String resolveExternalOrderId(String idempotencyKey, AliExpressBffController.PlaceOrderRequest request) {
        String requestedExternalOrderId = trimToNull(request.externalOrderId());
        if (requestedExternalOrderId != null) {
            return requestedExternalOrderId;
        }
        if (idempotencyKey != null) {
            return idempotencyKey.length() <= 128 ? idempotencyKey : "bff-" + sha256(idempotencyKey).substring(0, 32);
        }
        throw new IllegalStateException("AliExpress order idempotency key is required");
    }

    private String fingerprint(AliExpressBffController.PlaceOrderRequest request, String externalOrderId) {
        Map<String, Object> payload = new LinkedHashMap<>(request.toUpstreamPayload());
        payload.put("externalOrderId", externalOrderId);
        return sha256(json(payload));
    }

    private Map<String, Object> readResponse(String rawResponse) {
        try {
            return objectMapper.readValue(rawResponse, RAW_RESPONSE);
        } catch (JsonProcessingException exception) {
            throw new ResponseStatusException(
                    HttpStatus.INTERNAL_SERVER_ERROR,
                    "Stored AliExpress idempotent response is not valid JSON"
            );
        }
    }

    private String sha256(String value) {
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256")
                    .digest((value == null ? "" : value).getBytes(StandardCharsets.UTF_8));
            StringBuilder hex = new StringBuilder(digest.length * 2);
            for (byte b : digest) {
                hex.append("%02x".formatted(b));
            }
            return hex.toString();
        } catch (NoSuchAlgorithmException exception) {
            throw new IllegalStateException("SHA-256 is not available", exception);
        }
    }

    private int normalizeLimit(Integer limit) {
        if (limit == null) {
            return DEFAULT_LIMIT;
        }
        return Math.max(1, Math.min(MAX_LIMIT, limit));
    }

    private Instant parseCursor(String cursor) {
        String value = trimToNull(cursor);
        if (value == null) {
            return null;
        }
        try {
            return Instant.parse(value);
        } catch (DateTimeParseException exception) {
            throw new IllegalArgumentException("cursor must be an ISO-8601 instant");
        }
    }

    private String json(Object value) {
        try {
            return objectMapper.writeValueAsString(value);
        } catch (JsonProcessingException exception) {
            return null;
        }
    }

    private String stringValue(Object value) {
        return value == null ? null : value.toString();
    }

    private BigDecimal decimalValue(Object value) {
        if (value instanceof Number number) {
            return BigDecimal.valueOf(number.doubleValue());
        }
        String string = stringValue(value);
        return string == null || string.isBlank() ? null : new BigDecimal(string);
    }

    @SuppressWarnings("unchecked")
    private BigDecimal totalAmountValue(Map<String, Object> response) {
        Object nested = response.get("totalAmount");
        if (nested instanceof Map<?, ?> map) {
            return decimalValue(((Map<String, Object>) map).get("value"));
        }
        return decimalValue(response.get("totalAmountValue"));
    }

    @SuppressWarnings("unchecked")
    private String totalAmountCurrency(Map<String, Object> response) {
        Object nested = response.get("totalAmount");
        if (nested instanceof Map<?, ?> map) {
            return stringValue(((Map<String, Object>) map).get("currency"));
        }
        return stringValue(response.get("totalAmountCurrency"));
    }

    private String trimToNull(String value) {
        if (value == null || value.isBlank()) {
            return null;
        }
        return value.trim();
    }
}
