package dev.aidropshipping.bffaimarketing.stripe;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.UUID;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.stereotype.Service;
import org.springframework.util.StringUtils;
import dev.aidropshipping.bffaimarketing.aliexpress.AliExpressExchangeUpstreamException;
import dev.aidropshipping.bffaimarketing.aliexpress.AliExpressFulfillmentService;
import dev.aidropshipping.bffaimarketing.config.StripeWebhookProperties;

@Service
@RequiredArgsConstructor
@Slf4j
class StripeWebhookService {

    private static final String CHECKOUT_COMPLETED = "checkout.session.completed";
    private static final String CHECKOUT_ASYNC_PAYMENT_SUCCEEDED = "checkout.session.async_payment_succeeded";
    private static final String DEFAULT_SOURCE_PREFERENCE = "ALLOW_BACKUP";

    private final StripeWebhookSignatureVerifier signatureVerifier;
    private final StripeWebhookEventRepository eventRepository;
    private final StripePaymentRepository paymentRepository;
    private final StripeFulfillmentJobRepository fulfillmentJobRepository;
    private final StripeFulfillmentAttemptRepository fulfillmentAttemptRepository;
    private final StripeFulfillmentMapper mapper;
    private final AliExpressFulfillmentService fulfillmentService;
    private final StripeWebhookProperties properties;
    private final ObjectMapper objectMapper = new ObjectMapper();

    Map<String, Object> handle(String payload, String stripeSignature) {
        signatureVerifier.verify(payload, stripeSignature);

        JsonNode event = readPayload(payload);
        String eventId = requiredText(event, "id", "Stripe event id is missing");
        String eventType = requiredText(event, "type", "Stripe event type is missing");
        log.info("Received Stripe webhook eventId={} eventType={}", eventId, eventType);
        StripeWebhookEventEntity eventEntity = reserveEvent(eventId, eventType, event.path("created").asLong(0), payload);
        if (!"PROCESSING".equals(eventEntity.getStatus()) && !"FAILED".equals(eventEntity.getStatus())) {
            log.info("Skipping completed Stripe webhook eventId={} status={}", eventId, eventEntity.getStatus());
            return duplicateResponse(eventId, eventEntity.getStatus(), event);
        }
        if ("FAILED".equals(eventEntity.getStatus())) {
            eventEntity.setStatus("PROCESSING");
            eventEntity.setErrorMessage(null);
            eventEntity.setUpdatedAt(Instant.now());
            eventRepository.saveAndFlush(eventEntity);
        }

        try {
            Map<String, Object> response = processEvent(eventId, eventType, event);
            eventEntity.setStatus(String.valueOf(response.get("status")));
            eventEntity.setUpdatedAt(Instant.now());
            eventRepository.save(eventEntity);
            return response;
        } catch (RuntimeException exception) {
            eventEntity.setStatus("FAILED");
            eventEntity.setErrorMessage(trim(exception.getMessage(), 1200));
            eventEntity.setUpdatedAt(Instant.now());
            eventRepository.save(eventEntity);
            log.warn(
                    "Stripe webhook processing failed eventId={} eventType={} errorType={} message={}",
                    eventId,
                    eventType,
                    exception.getClass().getSimpleName(),
                    trim(exception.getMessage(), 300)
            );
            throw exception;
        }
    }

    private Map<String, Object> duplicateResponse(String eventId, String status, JsonNode event) {
        Map<String, Object> response = new LinkedHashMap<>();
        response.put("status", status);
        response.put("eventId", eventId);
        response.put("duplicate", true);

        String sessionId = text(event.path("data").path("object"), "id");
        if (!StringUtils.hasText(sessionId)) {
            return response;
        }
        response.put("stripeSessionId", sessionId);
        fulfillmentJobRepository.findByStripeSessionId(sessionId).ifPresent(job -> {
            response.put("storeOrderId", job.getStoreOrderId());
            if (StringUtils.hasText(job.getAliExpressOrderId())) {
                response.put("aliExpressOrderId", job.getAliExpressOrderId());
            }
        });
        return response;
    }

    private StripeWebhookEventEntity reserveEvent(String eventId, String eventType, long stripeCreated, String payload) {
        return eventRepository.findById(eventId)
                .orElseGet(() -> {
                    Instant now = Instant.now();
                    StripeWebhookEventEntity entity = new StripeWebhookEventEntity();
                    entity.setEventId(eventId);
                    entity.setEventType(eventType);
                    entity.setStripeCreatedAt(stripeCreated > 0 ? Instant.ofEpochSecond(stripeCreated) : null);
                    entity.setStatus("PROCESSING");
                    entity.setRawPayload(payload);
                    entity.setCreatedAt(now);
                    entity.setUpdatedAt(now);
                    try {
                        return eventRepository.saveAndFlush(entity);
                    } catch (DataIntegrityViolationException exception) {
                        return eventRepository.findById(eventId).orElseThrow(() -> exception);
                    }
                });
    }

    private Map<String, Object> processEvent(String eventId, String eventType, JsonNode event) {
        if (!CHECKOUT_COMPLETED.equals(eventType) && !CHECKOUT_ASYNC_PAYMENT_SUCCEEDED.equals(eventType)) {
            return Map.of(
                    "status", "IGNORED",
                    "eventId", eventId,
                    "eventType", eventType
            );
        }

        JsonNode session = event.path("data").path("object");
        String sessionId = requiredText(session, "id", "Stripe checkout session id is missing");
        String paymentStatus = text(session, "payment_status");
        if (!"paid".equals(paymentStatus) && !"no_payment_required".equals(paymentStatus)) {
            return Map.of(
                    "status", "IGNORED",
                    "eventId", eventId,
                    "stripeSessionId", sessionId,
                    "reason", "checkout session is not paid"
            );
        }
        if (!properties.fulfillmentEnabled()) {
            return Map.of(
                    "status", "DELEGATED_TO_SUPABASE",
                    "eventId", eventId,
                    "stripeSessionId", sessionId,
                    "owner", "store-stripe-webhook"
            );
        }

        StripeFulfillmentJobEntity job = fulfillmentJobRepository.findByStripeSessionId(sessionId)
                .orElseGet(() -> createFulfillmentJob(eventId, sessionId, session));
        recordSuccessfulPayment(eventId, eventType, session, job.getStoreOrderId());
        if ("SUCCEEDED".equals(job.getStatus())) {
            return Map.of(
                    "status", "PROCESSED",
                    "eventId", eventId,
                    "stripeSessionId", sessionId,
                    "duplicate", true
            );
        }
        if ("PROCESSING".equals(job.getStatus())) {
            return Map.of(
                    "status", "PROCESSING",
                    "eventId", eventId,
                    "stripeSessionId", sessionId
            );
        }

        AliExpressFulfillmentService.FulfillmentRequest request = buildFulfillmentRequest(session, job.getStoreOrderId());
        String requestPayload = json(requestPayload(request));
        job.setStatus("PROCESSING");
        job.setLocalProductId(request.localProductId());
        job.setRequestPayload(requestPayload);
        job.setResponsePayload(null);
        job.setErrorMessage(null);
        job.setUpdatedAt(Instant.now());
        fulfillmentJobRepository.saveAndFlush(job);
        StripeFulfillmentAttemptEntity attempt = startAttempt(eventId, sessionId, job, requestPayload);
        log.info(
                "Starting AliExpress fulfillment eventId={} stripeSessionId={} storeOrderId={} localProductId={} attempt={}",
                eventId,
                sessionId,
                job.getStoreOrderId(),
                request.localProductId(),
                attempt.getAttemptNumber()
        );

        try {
            Map<String, Object> aliExpressResponse = fulfillmentService.placePaidStoreOrder(request);
            String responsePayload = json(aliExpressResponse);
            job.setStatus("SUCCEEDED");
            job.setAliExpressOrderId(text(aliExpressResponse, "aliExpressOrderId"));
            job.setAliExpressOrderStatus(text(aliExpressResponse, "status"));
            job.setSupplierPaymentStatus("UNKNOWN");
            job.setOrderCreatedAt(Instant.now());
            job.setResponsePayload(responsePayload);
            job.setUpdatedAt(Instant.now());
            fulfillmentJobRepository.save(job);
            completeAttempt(attempt, "SUCCEEDED", responsePayload, null);
            log.info(
                    "AliExpress fulfillment succeeded eventId={} stripeSessionId={} storeOrderId={} aliExpressOrderId={} attempt={}",
                    eventId,
                    sessionId,
                    job.getStoreOrderId(),
                    job.getAliExpressOrderId(),
                    attempt.getAttemptNumber()
            );

            Map<String, Object> response = new LinkedHashMap<>();
            response.put("status", "PROCESSED");
            response.put("eventId", eventId);
            response.put("stripeSessionId", sessionId);
            response.put("storeOrderId", job.getStoreOrderId());
            response.put("aliExpressOrderId", job.getAliExpressOrderId());
            return response;
        } catch (RuntimeException exception) {
            String errorPayload = json(errorPayload(exception));
            job.setStatus("FAILED");
            job.setErrorMessage(trim(exception.getMessage(), 1200));
            job.setResponsePayload(errorPayload);
            job.setUpdatedAt(Instant.now());
            fulfillmentJobRepository.save(job);
            completeAttempt(attempt, "FAILED", null, errorPayload);
            throw exception;
        }
    }

    private StripeFulfillmentAttemptEntity startAttempt(
            String eventId,
            String sessionId,
            StripeFulfillmentJobEntity job,
            String requestPayload
    ) {
        StripeFulfillmentAttemptEntity attempt = new StripeFulfillmentAttemptEntity();
        attempt.setId(UUID.randomUUID());
        attempt.setFulfillmentJobId(job.getId());
        attempt.setStripeEventId(eventId);
        attempt.setStripeSessionId(sessionId);
        attempt.setAttemptNumber(Math.toIntExact(fulfillmentAttemptRepository.countByFulfillmentJobId(job.getId()) + 1));
        attempt.setStatus("PROCESSING");
        attempt.setRequestPayload(requestPayload);
        attempt.setStartedAt(Instant.now());
        return fulfillmentAttemptRepository.saveAndFlush(attempt);
    }

    StripeFulfillmentResponse fulfillment(String storeOrderId, boolean refresh) {
        StripeFulfillmentJobEntity job = fulfillmentJobRepository
                .findFirstByStoreOrderIdOrderByCreatedAtDesc(storeOrderId)
                .orElseThrow(() -> new StripeFulfillmentNotFoundException(storeOrderId));
        if (refresh && StringUtils.hasText(job.getAliExpressOrderId())) {
            refreshAliExpressStatus(job);
        }
        StripePaymentEntity payment = paymentRepository
                .findFirstByStoreOrderIdOrderByCreatedAtDesc(storeOrderId)
                .orElse(null);
        return StripeFulfillmentResponse.from(job, payment);
    }

    int refreshPendingFulfillments() {
        var jobs = fulfillmentJobRepository.findTop50ByStatusInOrderByUpdatedAtAsc(java.util.List.of(
                "SUCCEEDED",
                StripeFulfillmentStatus.ORDER_CREATED.name(),
                StripeFulfillmentStatus.SUPPLIER_PAYMENT_PENDING.name(),
                StripeFulfillmentStatus.SUPPLIER_PAYMENT_PROCESSING.name()
        ));
        jobs.stream()
                .filter(job -> StringUtils.hasText(job.getAliExpressOrderId()))
                .forEach(this::refreshAliExpressStatus);
        return jobs.size();
    }

    private void refreshAliExpressStatus(StripeFulfillmentJobEntity job) {
        Instant checkedAt = Instant.now();
        try {
            Map<String, Object> response = fulfillmentService.getOrderStatus(job.getAliExpressOrderId());
            String aliExpressStatus = text(response, "status");
            StripeFulfillmentStatus status = StripeFulfillmentStatus.fromAliExpressOrderStatus(aliExpressStatus);
            job.setAliExpressOrderStatus(aliExpressStatus);
            job.setStatus(status.name());
            job.setSupplierPaymentStatus(supplierPaymentStatus(status));
            if (status == StripeFulfillmentStatus.SUPPLIER_PAID && job.getSupplierPaidAt() == null) {
                job.setSupplierPaidAt(checkedAt);
            }
            job.setErrorMessage(null);
        } catch (RuntimeException exception) {
            job.setErrorMessage(trim("AliExpress status refresh failed: " + exception.getMessage(), 1200));
            log.warn(
                    "stripe_flow stage=aliexpress_status_refresh_failed storeOrderId={} aliExpressOrderId={} errorType={}",
                    job.getStoreOrderId(),
                    job.getAliExpressOrderId(),
                    exception.getClass().getSimpleName()
            );
        }
        job.setAliExpressStatusCheckedAt(checkedAt);
        job.setUpdatedAt(checkedAt);
        fulfillmentJobRepository.save(job);
    }

    private String supplierPaymentStatus(StripeFulfillmentStatus status) {
        return switch (status) {
            case SUPPLIER_PAYMENT_PENDING -> "PENDING";
            case SUPPLIER_PAYMENT_PROCESSING -> "PROCESSING";
            case SUPPLIER_PAID -> "PAID";
            case ORDER_CANCELLED -> "CANCELLED";
            default -> "UNKNOWN";
        };
    }

    private void completeAttempt(
            StripeFulfillmentAttemptEntity attempt,
            String status,
            String responsePayload,
            String errorPayload
    ) {
        attempt.setStatus(status);
        attempt.setResponsePayload(responsePayload);
        attempt.setErrorPayload(errorPayload);
        attempt.setCompletedAt(Instant.now());
        fulfillmentAttemptRepository.save(attempt);
    }

    private Map<String, Object> errorPayload(RuntimeException exception) {
        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("status", "FAILED");
        payload.put("errorType", exception.getClass().getSimpleName());
        payload.put("message", exception.getMessage());
        if (exception instanceof AliExpressExchangeUpstreamException upstreamException) {
            payload.put("upstreamStatus", upstreamException.statusCode().value());
            payload.put("upstreamBody", upstreamException.body());
        }
        return payload;
    }

    private StripeFulfillmentJobEntity createFulfillmentJob(String eventId, String sessionId, JsonNode session) {
        Instant now = Instant.now();
        StripeFulfillmentJobEntity entity = new StripeFulfillmentJobEntity();
        entity.setId(UUID.randomUUID());
        entity.setStripeEventId(eventId);
        entity.setStripeSessionId(sessionId);
        entity.setStoreOrderId(resolveStoreOrderId(session, sessionId));
        entity.setStatus("READY");
        entity.setCreatedAt(now);
        entity.setUpdatedAt(now);
        try {
            return fulfillmentJobRepository.saveAndFlush(entity);
        } catch (DataIntegrityViolationException exception) {
            return fulfillmentJobRepository.findByStripeSessionId(sessionId).orElseThrow(() -> exception);
        }
    }

    private void recordSuccessfulPayment(String eventId, String eventType, JsonNode session, String storeOrderId) {
        String sessionId = requiredText(session, "id", "Stripe checkout session id is missing");
        Instant now = Instant.now();
        StripePaymentEntity payment = paymentRepository.findByStripeSessionId(sessionId)
                .orElseGet(() -> {
                    StripePaymentEntity entity = new StripePaymentEntity();
                    entity.setId(UUID.randomUUID());
                    entity.setStripeSessionId(sessionId);
                    entity.setCreatedAt(now);
                    return entity;
                });
        JsonNode metadata = session.path("metadata");
        payment.setStripeEventId(eventId);
        payment.setStripePaymentIntentId(firstText(session, "payment_intent"));
        payment.setStoreOrderId(storeOrderId);
        payment.setLocalProductId(firstText(metadata, "local_product_id", "product_id"));
        payment.setStatus("SUCCEEDED");
        payment.setAmountTotal(session.path("amount_total").isNumber() ? session.path("amount_total").asLong() : null);
        payment.setCurrency(firstText(session, "currency"));
        payment.setCustomerEmail(firstText(session.path("customer_details"), "email"));
        payment.setSuccessReason("%s payment_status=%s".formatted(eventType, firstText(session, "payment_status")));
        payment.setRawSession(session.toString());
        payment.setPaidAt(now);
        payment.setUpdatedAt(now);
        paymentRepository.saveAndFlush(payment);
    }

    private AliExpressFulfillmentService.FulfillmentRequest buildFulfillmentRequest(JsonNode session, String storeOrderId) {
        JsonNode metadata = session.path("metadata");
        String localProductId = firstText(metadata, "local_product_id", "product_id");
        if (!StringUtils.hasText(localProductId)) {
            throw new StripeWebhookValidationException("Stripe checkout metadata must contain local_product_id or product_id");
        }
        int quantity = positiveInt(firstText(metadata, "quantity"), 1);
        StripeShippingAddress shippingAddress = shippingAddress(session);

        return new AliExpressFulfillmentService.FulfillmentRequest(
                "STORE-" + storeOrderId,
                "stripe:" + storeOrderId,
                mapper.toAliExpressShippingAddress(shippingAddress),
                localProductId,
                quantity,
                textOrDefault(metadata, "source_preference", DEFAULT_SOURCE_PREFERENCE),
                positiveLong(firstText(metadata, "source_id")),
                firstText(metadata, "logistics_service_name")
        );
    }

    private StripeShippingAddress shippingAddress(JsonNode session) {
        JsonNode collectedShipping = session.path("collected_information").path("shipping_details");
        JsonNode shipping = collectedShipping.isObject()
                ? collectedShipping
                : session.path("shipping_details");
        JsonNode customer = session.path("customer_details");
        JsonNode address = shipping.path("address").isMissingNode() || shipping.path("address").isNull()
                ? customer.path("address")
                : shipping.path("address");

        StripeShippingAddress result = new StripeShippingAddress(
                firstText(shipping, customer, "name"),
                firstText(shipping, customer, "phone"),
                firstText(customer, "email"),
                firstText(address, "country"),
                firstText(address, "state"),
                firstText(address, "city"),
                firstText(address, "line1"),
                firstText(address, "line2"),
                firstText(address, "postal_code")
        );
        if (!StringUtils.hasText(result.fullName())
                || !StringUtils.hasText(result.phoneNumber())
                || !StringUtils.hasText(result.countryIsoCode())
                || !StringUtils.hasText(result.city())
                || !StringUtils.hasText(result.addressLine1())
                || !StringUtils.hasText(result.zipCode())) {
            throw new StripeWebhookValidationException("Stripe checkout session has incomplete shipping address");
        }
        return result;
    }

    private String resolveStoreOrderId(JsonNode session, String sessionId) {
        String value = firstText(session.path("metadata"), "store_order_id");
        if (!StringUtils.hasText(value)) {
            value = firstText(session, "client_reference_id");
        }
        return StringUtils.hasText(value) ? value : sessionId;
    }

    private JsonNode readPayload(String payload) {
        try {
            return objectMapper.readTree(payload);
        } catch (JsonProcessingException exception) {
            throw new StripeWebhookValidationException("Stripe webhook payload is not valid JSON");
        }
    }

    private Map<String, Object> requestPayload(AliExpressFulfillmentService.FulfillmentRequest request) {
        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("externalOrderId", request.externalOrderId());
        payload.put("idempotencyKey", request.idempotencyKey());
        payload.put("shippingAddress", request.shippingAddress());
        payload.put("localProductId", request.localProductId());
        payload.put("quantity", request.quantity());
        payload.put("sourcePreference", request.sourcePreference());
        payload.put("sourceId", request.sourceId());
        payload.put("logisticsServiceName", request.logisticsServiceName());
        return payload;
    }

    private String json(Object value) {
        try {
            return objectMapper.writeValueAsString(value);
        } catch (JsonProcessingException exception) {
            return null;
        }
    }

    private String requiredText(JsonNode node, String field, String message) {
        String value = text(node, field);
        if (!StringUtils.hasText(value)) {
            throw new StripeWebhookValidationException(message);
        }
        return value;
    }

    private String text(Map<String, Object> map, String key) {
        Object value = map.get(key);
        return value == null ? null : String.valueOf(value);
    }

    private String text(JsonNode node, String field) {
        JsonNode value = node.path(field);
        return value.isMissingNode() || value.isNull() ? null : value.asText();
    }

    private String firstText(JsonNode node, String... fields) {
        for (String field : fields) {
            String value = text(node, field);
            if (StringUtils.hasText(value)) {
                return value.trim();
            }
        }
        return null;
    }

    private String firstText(JsonNode left, JsonNode right, String field) {
        String value = firstText(left, field);
        return StringUtils.hasText(value) ? value : firstText(right, field);
    }

    private String textOrDefault(JsonNode node, String field, String fallback) {
        String value = firstText(node, field);
        return StringUtils.hasText(value) ? value : fallback;
    }

    private int positiveInt(String value, int fallback) {
        if (!StringUtils.hasText(value)) {
            return fallback;
        }
        int parsed = Integer.parseInt(value);
        if (parsed <= 0) {
            throw new StripeWebhookValidationException("quantity must be positive");
        }
        return parsed;
    }

    private Long positiveLong(String value) {
        if (!StringUtils.hasText(value)) {
            return null;
        }
        long parsed = Long.parseLong(value);
        if (parsed <= 0) {
            throw new StripeWebhookValidationException("source_id must be positive");
        }
        return parsed;
    }

    private String trim(String value, int maxLength) {
        if (value == null || value.length() <= maxLength) {
            return value;
        }
        return value.substring(0, maxLength);
    }
}

class StripeWebhookValidationException extends RuntimeException {

    StripeWebhookValidationException(String message) {
        super(message);
    }
}
