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
@Table(name = "stripe_payments")
class StripePaymentEntity {

    @Id
    private UUID id;

    @Column(name = "stripe_event_id", nullable = false, length = 128)
    private String stripeEventId;

    @Column(name = "stripe_session_id", nullable = false, length = 128)
    private String stripeSessionId;

    @Column(name = "stripe_payment_intent_id", length = 128)
    private String stripePaymentIntentId;

    @Column(name = "store_order_id", nullable = false, length = 128)
    private String storeOrderId;

    @Column(name = "local_product_id", length = 128)
    private String localProductId;

    @Column(length = 32, nullable = false)
    private String status;

    @Column(name = "amount_total")
    private Long amountTotal;

    @Column(length = 3)
    private String currency;

    @Column(name = "customer_email", length = 254)
    private String customerEmail;

    @Column(name = "success_reason", nullable = false, length = 255)
    private String successReason;

    @Column(name = "raw_session", columnDefinition = "text")
    private String rawSession;

    @Column(name = "paid_at", nullable = false)
    private Instant paidAt;

    @Column(name = "created_at", nullable = false)
    private Instant createdAt;

    @Column(name = "updated_at", nullable = false)
    private Instant updatedAt;
}
