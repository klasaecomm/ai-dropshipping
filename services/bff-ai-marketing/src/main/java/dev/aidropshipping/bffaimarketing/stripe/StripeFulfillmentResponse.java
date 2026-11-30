package dev.aidropshipping.bffaimarketing.stripe;

import java.time.Instant;

record StripeFulfillmentResponse(
        String storeOrderId,
        String stripeSessionId,
        String stripePaymentStatus,
        Long amountTotal,
        String currency,
        String localProductId,
        String fulfillmentStatus,
        String aliExpressOrderId,
        String aliExpressOrderStatus,
        String supplierPaymentStatus,
        String errorMessage,
        Instant stripePaidAt,
        Instant aliExpressOrderCreatedAt,
        Instant aliExpressStatusCheckedAt,
        Instant supplierPaidAt,
        Instant updatedAt
) {
    static StripeFulfillmentResponse from(StripeFulfillmentJobEntity job, StripePaymentEntity payment) {
        return new StripeFulfillmentResponse(
                job.getStoreOrderId(),
                job.getStripeSessionId(),
                payment == null ? null : payment.getStatus(),
                payment == null ? null : payment.getAmountTotal(),
                payment == null ? null : payment.getCurrency(),
                job.getLocalProductId(),
                job.getStatus(),
                job.getAliExpressOrderId(),
                job.getAliExpressOrderStatus(),
                job.getSupplierPaymentStatus(),
                job.getErrorMessage(),
                payment == null ? null : payment.getPaidAt(),
                job.getOrderCreatedAt(),
                job.getAliExpressStatusCheckedAt(),
                job.getSupplierPaidAt(),
                job.getUpdatedAt()
        );
    }
}

class StripeFulfillmentNotFoundException extends RuntimeException {
    StripeFulfillmentNotFoundException(String storeOrderId) {
        super("Stripe fulfillment was not found for store order " + storeOrderId);
    }
}

class StripeFulfillmentException extends RuntimeException {
    StripeFulfillmentException(String message) {
        super(message);
    }

    StripeFulfillmentException(String message, Throwable cause) {
        super(message, cause);
    }
}
