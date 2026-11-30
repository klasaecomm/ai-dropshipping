package dev.aidropshipping.aliexpressexchange.infrastructure.persistence;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.PostLoad;
import jakarta.persistence.PostPersist;
import jakarta.persistence.Table;
import jakarta.persistence.Transient;
import java.time.Instant;
import lombok.Getter;
import lombok.NoArgsConstructor;
import lombok.Setter;
import org.springframework.data.domain.Persistable;

@Getter
@Setter
@NoArgsConstructor
@Entity
@Table(name = "aliexpress_order_commands")
class AliExpressOrderCommandEntity implements Persistable<String> {

    // The id is assigned by the caller, so Spring Data cannot tell a new row from an existing one and would
    // merge (select, then insert or update). A reservation must be a plain INSERT: two concurrent reservations
    // of the same order then collide on the primary key instead of the second one overwriting the first.
    @Transient
    private boolean insertPending;

    @Override
    public String getId() {
        return externalOrderId;
    }

    @Override
    public boolean isNew() {
        return insertPending;
    }

    @PostPersist
    @PostLoad
    void markStored() {
        insertPending = false;
    }

    @Id
    @Column(name = "external_order_id", nullable = false, length = 128)
    private String externalOrderId;

    @Column(name = "request_fingerprint", nullable = false, length = 64)
    private String requestFingerprint;

    @Column(name = "status", nullable = false, length = 32)
    private String status;

    @Column(name = "ali_express_order_id", length = 128)
    private String aliExpressOrderId;

    @Column(name = "raw_response", length = 1_000_000)
    private String rawResponse;

    @Column(name = "last_error", length = 2000)
    private String lastError;

    @Column(name = "attempt_count", nullable = false)
    private int attemptCount;

    @Column(name = "created_at", nullable = false)
    private Instant createdAt;

    @Column(name = "updated_at", nullable = false)
    private Instant updatedAt;
}
