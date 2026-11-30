package dev.aidropshipping.bffaimarketing.stripe;

import java.util.Locale;
import java.util.Set;

enum StripeFulfillmentStatus {
    PAYMENT_CONFIRMED,
    ORDER_SUBMITTING,
    ORDER_CREATED,
    SUPPLIER_PAYMENT_PENDING,
    SUPPLIER_PAYMENT_PROCESSING,
    SUPPLIER_PAID,
    ORDER_CANCELLED,
    VALIDATION_FAILED,
    ORDER_SUBMISSION_FAILED;

    private static final Set<String> PAID_ORDER_STATUSES = Set.of(
            "WAIT_SELLER_SEND_GOODS",
            "SELLER_PART_SEND_GOODS",
            "WAIT_BUYER_ACCEPT_GOODS",
            "WAIT_BUYER_ACCEPT_GOODS_PART",
            "FINISH"
    );
    private static final Set<String> PAYMENT_PROCESSING_ORDER_STATUSES = Set.of(
            "PAYMENT_PROCESSING",
            "FUND_PROCESSING",
            "RISK_CONTROL"
    );

    static StripeFulfillmentStatus fromAliExpressOrderStatus(String value) {
        if (value == null || value.isBlank()) {
            return ORDER_CREATED;
        }
        String status = value.trim().toUpperCase(Locale.ROOT);
        if ("WAIT_BUYER_PAY".equals(status) || "PLACE_ORDER_SUCCESS".equals(status)) {
            return SUPPLIER_PAYMENT_PENDING;
        }
        if (PAYMENT_PROCESSING_ORDER_STATUSES.contains(status)) {
            return SUPPLIER_PAYMENT_PROCESSING;
        }
        if (PAID_ORDER_STATUSES.contains(status)) {
            return SUPPLIER_PAID;
        }
        if ("CANCELLED".equals(status) || "CANCELED".equals(status)) {
            return ORDER_CANCELLED;
        }
        return ORDER_CREATED;
    }

    boolean isTerminal() {
        return this == SUPPLIER_PAID || this == ORDER_CANCELLED;
    }

    boolean needsStatusRefresh() {
        return this == ORDER_CREATED
                || this == SUPPLIER_PAYMENT_PENDING
                || this == SUPPLIER_PAYMENT_PROCESSING;
    }
}
