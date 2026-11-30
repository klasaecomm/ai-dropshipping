package dev.aidropshipping.metaadsexchange.meta.application;

import jakarta.transaction.Transactional;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import dev.aidropshipping.metaadsexchange.automation.domain.CampaignPreset;

import java.time.Duration;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

@SpringBootTest
@Transactional
class MetaAdsCommandExecutionServiceTests {

    private static final UUID META_ACCOUNT_ID = UUID.fromString("27412a67-648b-4aaa-b12d-53d5a195810d");

    private final MetaAdsCommandExecutionService executionService;

    @Autowired
    MetaAdsCommandExecutionServiceTests(MetaAdsCommandExecutionService executionService) {
        this.executionService = executionService;
    }

    @Test
    void startsCommandOnlyOnceForTheSameIdempotencyKeyEvenWithDifferentEventIds() {
        MetaAdsCommand firstDelivery = new MetaAdsCommand(
                "event-1",
                "user-1",
                "payment-123",
                META_ACCOUNT_ID,
                MetaAdsCommandType.CREATE_CAMPAIGN,
                "Idempotent Campaign",
                CampaignPreset.SALES,
                null,
                null,
                null,
                null,
                null
        );
        MetaAdsCommand secondDelivery = new MetaAdsCommand(
                "event-2",
                "user-1",
                "payment-123",
                META_ACCOUNT_ID,
                MetaAdsCommandType.CREATE_CAMPAIGN,
                "Idempotent Campaign",
                CampaignPreset.SALES,
                null,
                null,
                null,
                null,
                null
        );

        MetaAdsCommandExecutionDecision first = executionService.start(firstDelivery);
        MetaAdsCommandExecutionDecision second = executionService.start(secondDelivery);

        assertThat(first.shouldExecute()).isTrue();
        assertThat(second.shouldExecute()).isFalse();
        assertThat(second.previousResult().status()).isEqualTo(MetaAdManagementResult.Status.DUPLICATE);
    }

    @Test
    void allowsSameIdempotencyKeyForDifferentUsers() {
        MetaAdsCommand userOneCommand = new MetaAdsCommand(
                "event-1",
                "user-1",
                "payment-123",
                META_ACCOUNT_ID,
                MetaAdsCommandType.CREATE_CAMPAIGN,
                "User One Campaign",
                CampaignPreset.SALES,
                null,
                null,
                null,
                null,
                null
        );
        MetaAdsCommand userTwoCommand = new MetaAdsCommand(
                "event-2",
                "user-2",
                "payment-123",
                META_ACCOUNT_ID,
                MetaAdsCommandType.CREATE_CAMPAIGN,
                "User Two Campaign",
                CampaignPreset.SALES,
                null,
                null,
                null,
                null,
                null
        );

        MetaAdsCommandExecutionDecision first = executionService.start(userOneCommand);
        MetaAdsCommandExecutionDecision second = executionService.start(userTwoCommand);

        assertThat(first.shouldExecute()).isTrue();
        assertThat(second.shouldExecute()).isTrue();
    }

    @Test
    void marksTimedOutProcessingCommandAsFailed() {
        MetaAdsCommand command = new MetaAdsCommand(
                "event-timeout-1",
                "user-1",
                "payment-timeout-123",
                META_ACCOUNT_ID,
                MetaAdsCommandType.CREATE_CAMPAIGN,
                "Timed Out Campaign",
                CampaignPreset.SALES,
                null,
                null,
                null,
                null,
                null
        );

        MetaAdsCommandExecutionDecision first = executionService.start(command);
        int recovered = executionService.markTimedOutProcessingAsFailed(Duration.ZERO);
        MetaAdsCommandExecutionDecision duplicate = executionService.start(command);

        assertThat(first.shouldExecute()).isTrue();
        assertThat(recovered).isEqualTo(1);
        assertThat(duplicate.shouldExecute()).isFalse();
        assertThat(duplicate.previousResult().status()).isEqualTo(MetaAdManagementResult.Status.FAILED);
        assertThat(duplicate.previousResult().message()).contains("timed out");
    }
}
