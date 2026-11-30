package dev.aidropshipping.metaadsexchange.automation.persistence;

import org.junit.jupiter.api.Test;

import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

class AlertDeliveryEntityTests {

    @Test
    void truncatesLongMessageAndErrorToDatabaseColumnLimits() {
        AlertDeliveryEntity delivery = AlertDeliveryEntity.create(
                "user-1",
                UUID.fromString("27412a67-648b-4aaa-b12d-53d5a195810d"),
                UUID.randomUUID(),
                UUID.randomUUID(),
                AlertChannel.SLACK,
                AlertDeliveryStatus.FAILED,
                "ACTION_EXECUTION_FAILED",
                "m".repeat(5000),
                "e".repeat(5000)
        );

        assertThat(delivery.getMessage()).hasSize(4000);
        assertThat(delivery.getLastError()).hasSize(4000);
    }
}
