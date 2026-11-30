package dev.aidropshipping.bffaimarketing.aliexpress;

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
@Table(name = "aliexpress_product_fulfillment_events")
class AliExpressProductFulfillmentEventEntity {

    @Id
    private UUID id;

    @Column(name = "local_product_id", nullable = false, length = 128)
    private String localProductId;

    @Column(name = "external_order_id", nullable = false, length = 128)
    private String externalOrderId;

    @Column(nullable = false)
    private int quantity;

    @Column(nullable = false, length = 32)
    private String stage;

    @Column(nullable = false, length = 32)
    private String outcome;

    @Column(name = "http_status")
    private Integer httpStatus;

    @Column(name = "error_code", length = 128)
    private String errorCode;

    @Column(name = "exception_type", length = 255)
    private String exceptionType;

    @Column(length = 1000)
    private String message;

    @Column(name = "correlation_id", nullable = false, length = 128)
    private String correlationId;

    @Column(name = "aliexpress_order_id", length = 128)
    private String aliExpressOrderId;

    @Column(name = "details_payload", columnDefinition = "text")
    private String detailsPayload;

    @Column(name = "created_at", nullable = false)
    private Instant createdAt;

    @Column(name = "completed_at")
    private Instant completedAt;
}
