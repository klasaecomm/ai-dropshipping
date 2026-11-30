package dev.aidropshipping.metaadsexchange.automation.application;

import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import dev.aidropshipping.metaadsexchange.automation.domain.RuleAction;
import dev.aidropshipping.metaadsexchange.automation.persistence.AlertChannel;
import dev.aidropshipping.metaadsexchange.automation.persistence.AlertDeliveryEntity;
import dev.aidropshipping.metaadsexchange.automation.persistence.AlertDeliveryRepository;
import dev.aidropshipping.metaadsexchange.automation.persistence.AlertDeliveryStatus;
import dev.aidropshipping.metaadsexchange.automation.persistence.AutomationRecommendationEntity;
import dev.aidropshipping.metaadsexchange.automation.persistence.AutomationSeverity;
import dev.aidropshipping.metaadsexchange.config.alerts.AppAlertsProperties;

import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class AlertServiceTests {

    private static final UUID ACCOUNT_ID = UUID.fromString("27412a67-648b-4aaa-b12d-53d5a195810d");

    private final AlertDeliveryRepository repository = mock(AlertDeliveryRepository.class);

    @Test
    void highSeverityRecommendationStoresSkippedDeliveriesWhenChannelsAreNotConfigured() {
        AlertService service = new AlertService(
                new AppAlertsProperties(
                        new AppAlertsProperties.Slack(false, null),
                        new AppAlertsProperties.Telegram(false, null, null)
                ),
                repository
        );
        when(repository.save(any(AlertDeliveryEntity.class))).thenAnswer(invocation -> invocation.getArgument(0));

        service.recommendationCreated(recommendation(AutomationSeverity.HIGH));

        ArgumentCaptor<AlertDeliveryEntity> delivery = ArgumentCaptor.captor();
        verify(repository, org.mockito.Mockito.times(2)).save(delivery.capture());
        assertThat(delivery.getAllValues())
                .extracting(AlertDeliveryEntity::getStatus)
                .containsExactly(AlertDeliveryStatus.SKIPPED, AlertDeliveryStatus.SKIPPED);
        assertThat(delivery.getAllValues())
                .extracting(AlertDeliveryEntity::getChannel)
                .containsExactly(AlertChannel.SLACK, AlertChannel.TELEGRAM);
        assertThat(delivery.getAllValues())
                .allSatisfy(saved -> {
                    assertThat(saved.getOwnerUserId()).isEqualTo("user-1");
                    assertThat(saved.getMetaAccountId()).isEqualTo(ACCOUNT_ID);
                    assertThat(saved.getEventType()).isEqualTo("RECOMMENDATION_CREATED");
                });
    }

    @Test
    void mediumSeverityRecommendationDoesNotCreateAlertDeliveries() {
        AlertService service = new AlertService(
                new AppAlertsProperties(
                        new AppAlertsProperties.Slack(false, null),
                        new AppAlertsProperties.Telegram(false, null, null)
                ),
                repository
        );

        service.recommendationCreated(recommendation(AutomationSeverity.MEDIUM));

        verify(repository, never()).save(any());
    }

    private static AutomationRecommendationEntity recommendation(AutomationSeverity severity) {
        return AutomationRecommendationEntity.create(
                AutomationRecommendationEntity.AutomationRecommendationCreation.builder()
                        .ownerUserId("user-1")
                        .metaAccountId(ACCOUNT_ID)
                        .action(RuleAction.PAUSE_AD_SET)
                        .severity(severity)
                        .moduleName("Kill rules")
                        .reason("Contribution margin is below threshold")
                        .metaCampaignId("campaign-1")
                        .metaAdsetId("adset-1")
                        .build()
        );
    }
}
