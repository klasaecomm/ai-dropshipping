package dev.aidropshipping.bffaimarketing.aliexpress;

import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;

record AliExpressProductFulfillmentEventsResponse(
        String localProductId,
        List<AliExpressProductFulfillmentEventResponse> events
) {
}

record AliExpressProductFulfillmentEventResponse(
        UUID eventId,
        String externalOrderId,
        int quantity,
        String stage,
        String outcome,
        Integer httpStatus,
        String errorCode,
        String exceptionType,
        String message,
        String correlationId,
        String aliExpressOrderId,
        Map<String, Object> details,
        Instant createdAt,
        Instant completedAt
) {
}
