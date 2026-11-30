package dev.aidropshipping.aliexpressexchange.infrastructure.persistence;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.ActiveProfiles;
import dev.aidropshipping.aliexpressexchange.domain.model.AliExpressOrderConflictException;
import dev.aidropshipping.aliexpressexchange.domain.model.PlacedAliExpressOrder;
import dev.aidropshipping.aliexpressexchange.domain.port.AliExpressOrderCommandPort;

@SpringBootTest
@ActiveProfiles("test")
class DatabaseAliExpressOrderCommandAdapterTest {

    @Autowired
    private AliExpressOrderCommandPort commands;

    @Autowired
    private JpaAliExpressOrderCommandRepository repository;

    @Test
    void persistsSuccessfulReplayWithoutAnotherSubmissionReservation() {
        String externalOrderId = "STORE-" + UUID.randomUUID();
        String fingerprint = "a".repeat(64);
        PlacedAliExpressOrder placed = new PlacedAliExpressOrder("ALI-123", "{\"ok\":true}");

        assertThat(commands.reserve(externalOrderId, fingerprint)).isEmpty();
        commands.markSucceeded(externalOrderId, fingerprint, placed);

        assertThat(commands.reserve(externalOrderId, fingerprint)).contains(placed);
    }

    @Test
    void blocksRetryAfterUnknownSupplierOutcome() {
        String externalOrderId = "STORE-" + UUID.randomUUID();
        String fingerprint = "b".repeat(64);

        assertThat(commands.reserve(externalOrderId, fingerprint)).isEmpty();
        commands.markUnknown(externalOrderId, fingerprint, new RuntimeException("timeout"));

        assertThatThrownBy(() -> commands.reserve(externalOrderId, fingerprint))
                .isInstanceOf(AliExpressOrderConflictException.class);
        assertThat(repository.findById(externalOrderId).orElseThrow())
                .satisfies(command -> {
                    assertThat(command.getStatus()).isEqualTo("UNKNOWN");
                    assertThat(command.getAttemptCount()).isEqualTo(1);
                    assertThat(command.getLastError()).contains("RuntimeException: timeout");
                });
    }

    @Test
    void blocksConcurrentReservationWhileSupplierSubmissionIsInProgress() {
        String externalOrderId = "STORE-" + UUID.randomUUID();
        String fingerprint = "c".repeat(64);

        assertThat(commands.reserve(externalOrderId, fingerprint)).isEmpty();

        assertThatThrownBy(() -> commands.reserve(externalOrderId, fingerprint))
                .isInstanceOf(AliExpressOrderConflictException.class);
        assertThat(repository.findById(externalOrderId).orElseThrow())
                .satisfies(command -> {
                    assertThat(command.getStatus()).isEqualTo("SUBMITTING");
                    assertThat(command.getAttemptCount()).isEqualTo(1);
                });
    }

    @Test
    void rearmsOnlyKnownRejectedCommandAndReplaysItsLaterSuccess() {
        String externalOrderId = "STORE-" + UUID.randomUUID();
        String rejectedFingerprint = "d".repeat(64);
        String correctedFingerprint = "e".repeat(64);
        PlacedAliExpressOrder placed = new PlacedAliExpressOrder("ALI-RETRY-123", "{\"ok\":true}");

        assertThat(commands.reserve(externalOrderId, rejectedFingerprint)).isEmpty();
        commands.markKnownRejected(
                externalOrderId,
                rejectedFingerprint,
                new RuntimeException("address rejected")
        );

        assertThat(commands.reserve(externalOrderId, correctedFingerprint)).isEmpty();
        assertThat(repository.findById(externalOrderId).orElseThrow())
                .satisfies(command -> {
                    assertThat(command.getStatus()).isEqualTo("SUBMITTING");
                    assertThat(command.getRequestFingerprint()).isEqualTo(correctedFingerprint);
                    assertThat(command.getAttemptCount()).isEqualTo(2);
                    assertThat(command.getLastError()).isNull();
                });

        commands.markSucceeded(externalOrderId, correctedFingerprint, placed);

        assertThat(commands.reserve(externalOrderId, correctedFingerprint)).contains(placed);
    }

    @Test
    void rejectsChangedRequestAfterSupplierOrderSucceeded() {
        String externalOrderId = "STORE-" + UUID.randomUUID();
        String originalFingerprint = "f".repeat(64);
        String changedFingerprint = "0".repeat(64);

        assertThat(commands.reserve(externalOrderId, originalFingerprint)).isEmpty();
        commands.markSucceeded(
                externalOrderId,
                originalFingerprint,
                new PlacedAliExpressOrder("ALI-IMMUTABLE-123", "{\"ok\":true}")
        );

        assertThatThrownBy(() -> commands.reserve(externalOrderId, changedFingerprint))
                .isInstanceOf(AliExpressOrderConflictException.class);
    }

    @Test
    void rejectsCompletionFromAStaleOrDifferentSubmissionOwner() {
        String externalOrderId = "STORE-" + UUID.randomUUID();
        String reservedFingerprint = "1".repeat(64);
        String staleFingerprint = "2".repeat(64);

        assertThat(commands.reserve(externalOrderId, reservedFingerprint)).isEmpty();

        assertThatThrownBy(() -> commands.markSucceeded(
                externalOrderId,
                staleFingerprint,
                new PlacedAliExpressOrder("ALI-STALE-123", "{\"ok\":true}")
        )).isInstanceOf(AliExpressOrderConflictException.class);
        assertThat(repository.findById(externalOrderId).orElseThrow())
                .satisfies(command -> {
                    assertThat(command.getStatus()).isEqualTo("SUBMITTING");
                    assertThat(command.getAliExpressOrderId()).isNull();
                    assertThat(command.getRequestFingerprint()).isEqualTo(reservedFingerprint);
                });
    }
}
