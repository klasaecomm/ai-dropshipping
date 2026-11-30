package dev.aidropshipping.metaadsexchange.meta.persistence;

import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

class MetaAdsCommandExecutionEntityTests {

    @Test
    void truncatesLongCompletedResultMessageToDatabaseColumnLimit() {
        MetaAdsCommandExecutionEntity execution = MetaAdsCommandExecutionEntity.start(
                "idempotency-1",
                "user-1",
                "event-1",
                "CREATE_CAMPAIGN"
        );

        execution.complete("COMPLETED", "m".repeat(5000), "campaign-1");

        assertThat(execution.getResultMessage()).hasSize(4000);
    }

    @Test
    void truncatesLongFailedResultMessageToDatabaseColumnLimit() {
        MetaAdsCommandExecutionEntity execution = MetaAdsCommandExecutionEntity.start(
                "idempotency-1",
                "user-1",
                "event-1",
                "CREATE_CAMPAIGN"
        );

        execution.fail("FAILED", "e".repeat(5000), null);

        assertThat(execution.getResultMessage()).hasSize(4000);
    }
}
