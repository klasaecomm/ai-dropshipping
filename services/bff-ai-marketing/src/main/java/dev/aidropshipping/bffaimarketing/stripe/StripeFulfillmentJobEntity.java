package dev.aidropshipping.bffaimarketing.stripe;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import java.time.Instant;
import java.util.UUID;
import lombok.Getter;
import lombok.NoArgsConstructor;
import lombok.Setter;

@Getter
@Setter
@NoArgsConstructor
@Entity
@Table(name = "stripe_fulfillment_jobs")
class StripeFulfillmentJobEntity {

    @Id
    private UUID id;

    @Column(name = "stripe_event_id", nullable = false, length = 128)
    private String stripeEventId;

    @Column(name = "stripe_session_id", nullable = false, length = 128)
    private String stripeSessionId;

    @Column(name = "store_order_id", nullable = false, length = 128)
    private String storeOrderId;

    @Column(name = "local_product_id", length = 128)
    private String localProductId;

    @Column(nullable = false, length = 32)
    private String status;

    @Column(name = "ali_express_order_id", length = 128)
    private String aliExpressOrderId;

    @Column(name = "ali_express_order_status", length = 64)
    private String aliExpressOrderStatus;

    @Column(name = "supplier_payment_status", length = 32)
    private String supplierPaymentStatus;

    @Column(name = "order_created_at")
    private Instant orderCreatedAt;

    @Column(name = "ali_express_status_checked_at")
    private Instant aliExpressStatusCheckedAt;

    @Column(name = "supplier_paid_at")
    private Instant supplierPaidAt;

    @Column(name = "error_message", length = 1200)
    private String errorMessage;

    @Column(name = "request_payload", columnDefinition = "text")
    private String requestPayload;

    @Column(name = "response_payload", columnDefinition = "text")
    private String responsePayload;

    @Column(name = "created_at", nullable = false)
    private Instant createdAt;

    @Column(name = "updated_at", nullable = false)
    private Instant updatedAt;
}
