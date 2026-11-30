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
@Table(name = "stripe_fulfillment_attempts")
class StripeFulfillmentAttemptEntity {

    @Id
    private UUID id;

    @Column(name = "fulfillment_job_id", nullable = false)
    private UUID fulfillmentJobId;

    @Column(name = "stripe_event_id", nullable = false, length = 128)
    private String stripeEventId;

    @Column(name = "stripe_session_id", nullable = false, length = 128)
    private String stripeSessionId;

    @Column(name = "attempt_number", nullable = false)
    private int attemptNumber;

    @Column(nullable = false, length = 32)
    private String status;

    @Column(name = "request_payload", nullable = false, columnDefinition = "text")
    private String requestPayload;

    @Column(name = "response_payload", columnDefinition = "text")
    private String responsePayload;

    @Column(name = "error_payload", columnDefinition = "text")
    private String errorPayload;

    @Column(name = "started_at", nullable = false)
    private Instant startedAt;

    @Column(name = "completed_at")
    private Instant completedAt;
}
