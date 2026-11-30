package dev.aidropshipping.metaadsexchange.meta.application;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import dev.aidropshipping.metaadsexchange.automation.domain.CampaignPreset;

import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.argThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class MetaAdsCommandHandlerTests {

    private static final UUID META_ACCOUNT_ID = UUID.fromString("27412a67-648b-4aaa-b12d-53d5a195810d");

    private final MetaAdManagementService managementService = mock(MetaAdManagementService.class);
    private final MetaAdsCommandExecutionService executionService = mock(MetaAdsCommandExecutionService.class);
    private final MetaAdsCommandHandler handler = new MetaAdsCommandHandler(
            new ObjectMapper(),
            managementService,
            executionService
    );

    @Test
    void consumesCreateCampaignCommandPayload() {
        when(executionService.start(any(MetaAdsCommand.class))).thenReturn(MetaAdsCommandExecutionDecision.execute());
        when(managementService.execute(argThat(command ->
                "event-1".equals(command.eventId())
                        && "user-1".equals(command.ownerUserId())
                        && "create-campaign-order-1".equals(command.idempotencyKey())
                        && META_ACCOUNT_ID.equals(command.metaAccountId())
                        && command.type() == MetaAdsCommandType.CREATE_CAMPAIGN
                        && "Queue Campaign".equals(command.campaignName())
                        && command.preset() == CampaignPreset.SALES
        ))).thenReturn(MetaAdManagementResult.completed("Campaign created", "campaign-1"));

        MetaAdManagementResult result = handler.handle("""
                {
                  "eventId": "event-1",
                  "ownerUserId": "user-1",
                  "idempotencyKey": "create-campaign-order-1",
                  "metaAccountId": "27412a67-648b-4aaa-b12d-53d5a195810d",
                  "type": "CREATE_CAMPAIGN",
                  "campaignName": "Queue Campaign",
                  "preset": "SALES"
                }
                """);

        assertThat(result).isEqualTo(MetaAdManagementResult.completed("Campaign created", "campaign-1"));
        verify(executionService).finish("user-1", "create-campaign-order-1", MetaAdManagementResult.completed("Campaign created", "campaign-1"));
    }

    @Test
    void consumesAdSetBudgetCommandPayload() {
        when(executionService.start(any(MetaAdsCommand.class))).thenReturn(MetaAdsCommandExecutionDecision.execute());
        when(managementService.execute(argThat(command ->
                command.type() == MetaAdsCommandType.SET_ADSET_DAILY_BUDGET
                        && META_ACCOUNT_ID.equals(command.metaAccountId())
                        && "adset-1".equals(command.adSetId())
                        && command.dailyBudget().equals(2500L)
        ))).thenReturn(MetaAdManagementResult.completed("Ad set daily budget updated", "adset-1"));

        MetaAdManagementResult result = handler.handle("""
                {
                  "eventId": "event-2",
                  "ownerUserId": "user-1",
                  "idempotencyKey": "set-budget-adset-1-2500",
                  "metaAccountId": "27412a67-648b-4aaa-b12d-53d5a195810d",
                  "type": "SET_ADSET_DAILY_BUDGET",
                  "adSetId": "adset-1",
                  "dailyBudget": 2500
                }
                """);

        assertThat(result).isEqualTo(MetaAdManagementResult.completed("Ad set daily budget updated", "adset-1"));
    }

    @Test
    void ignoresDuplicateCommandWithoutExecutingSideEffectAgain() {
        when(executionService.start(any(MetaAdsCommand.class)))
                .thenReturn(MetaAdsCommandExecutionDecision.execute())
                .thenReturn(MetaAdsCommandExecutionDecision.duplicate(
                        MetaAdManagementResult.duplicate("Duplicate command ignored", "campaign-1")
                ));
        when(managementService.execute(any(MetaAdsCommand.class)))
                .thenReturn(MetaAdManagementResult.completed("Campaign created", "campaign-1"));

        String payload = """
                {
                  "eventId": "event-duplicate-1",
                  "ownerUserId": "user-1",
                  "idempotencyKey": "create-campaign-duplicate",
                  "metaAccountId": "27412a67-648b-4aaa-b12d-53d5a195810d",
                  "type": "CREATE_CAMPAIGN",
                  "campaignName": "Queue Campaign",
                  "preset": "SALES"
                }
                """;
        String duplicatePayloadWithDifferentEventId = """
                {
                  "eventId": "event-duplicate-2",
                  "ownerUserId": "user-1",
                  "idempotencyKey": "create-campaign-duplicate",
                  "metaAccountId": "27412a67-648b-4aaa-b12d-53d5a195810d",
                  "type": "CREATE_CAMPAIGN",
                  "campaignName": "Queue Campaign",
                  "preset": "SALES"
                }
                """;

        MetaAdManagementResult first = handler.handle(payload);
        MetaAdManagementResult second = handler.handle(duplicatePayloadWithDifferentEventId);

        assertThat(first).isEqualTo(MetaAdManagementResult.completed("Campaign created", "campaign-1"));
        assertThat(second).isEqualTo(MetaAdManagementResult.duplicate("Duplicate command ignored", "campaign-1"));
        verify(managementService, times(1)).execute(any(MetaAdsCommand.class));
        verify(executionService, times(1)).finish(
                "user-1",
                "create-campaign-duplicate",
                MetaAdManagementResult.completed("Campaign created", "campaign-1")
        );
    }

    @Test
    void marksCommandAsFailedWhenManagementThrowsException() {
        when(executionService.start(any(MetaAdsCommand.class))).thenReturn(MetaAdsCommandExecutionDecision.execute());
        when(managementService.execute(any(MetaAdsCommand.class))).thenThrow(new IllegalStateException("Meta API timeout"));

        MetaAdManagementResult result = handler.handle("""
                {
                  "eventId": "event-timeout-1",
                  "ownerUserId": "user-1",
                  "idempotencyKey": "throwing-command",
                  "metaAccountId": "27412a67-648b-4aaa-b12d-53d5a195810d",
                  "type": "CREATE_CAMPAIGN",
                  "campaignName": "Queue Campaign",
                  "preset": "SALES"
                }
                """);

        assertThat(result.status()).isEqualTo(MetaAdManagementResult.Status.FAILED);
        assertThat(result.message()).isEqualTo("Command execution failed: Meta API timeout");
        verify(executionService).finish("user-1", "throwing-command", result);
    }
}
