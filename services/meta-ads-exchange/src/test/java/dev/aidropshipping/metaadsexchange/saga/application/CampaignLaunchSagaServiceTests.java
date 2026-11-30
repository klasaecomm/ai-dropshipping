package dev.aidropshipping.metaadsexchange.saga.application;

import jakarta.transaction.Transactional;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.beans.factory.annotation.Autowired;
import dev.aidropshipping.metaadsexchange.automation.domain.CampaignPreset;
import dev.aidropshipping.metaadsexchange.meta.domain.MetaCampaignType;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaCampaignLaunchRequestRepository;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaRequestStatus;
import dev.aidropshipping.metaadsexchange.outbox.persistence.OutboxEventRepository;
import dev.aidropshipping.metaadsexchange.outbox.persistence.OutboxEventStatus;
import dev.aidropshipping.metaadsexchange.saga.persistence.SagaInstanceRepository;
import dev.aidropshipping.metaadsexchange.saga.persistence.SagaStatus;

import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

@SpringBootTest
@Transactional
class CampaignLaunchSagaServiceTests {

    private static final UUID META_ACCOUNT_ID = UUID.fromString("27412a67-648b-4aaa-b12d-53d5a195810d");

    private final CampaignLaunchSagaService sagaService;
    private final MetaCampaignLaunchRequestRepository requestRepository;
    private final SagaInstanceRepository sagaRepository;
    private final OutboxEventRepository outboxRepository;

    @Autowired
    CampaignLaunchSagaServiceTests(
            CampaignLaunchSagaService sagaService,
            MetaCampaignLaunchRequestRepository requestRepository,
            SagaInstanceRepository sagaRepository,
            OutboxEventRepository outboxRepository
    ) {
        this.sagaService = sagaService;
        this.requestRepository = requestRepository;
        this.sagaRepository = sagaRepository;
        this.outboxRepository = outboxRepository;
    }

    @Test
    void storesRequestSagaAndOutboxEventInOneTransactionalFlow() {
        CampaignLaunchAccepted accepted = sagaService.requestLaunch(
                "Transactional launch",
                "brand-1",
                "product-1",
                MetaCampaignType.SCALING,
                CampaignPreset.SALES,
                META_ACCOUNT_ID,
                "user-1"
        );

        assertThat(requestRepository.findById(accepted.requestId()))
                .get()
                .satisfies(request -> {
                    assertThat(request.getCampaignName()).isEqualTo("Transactional launch");
                    assertThat(request.getOwnerUserId()).isEqualTo("user-1");
                    assertThat(request.getBrandId()).isEqualTo("brand-1");
                    assertThat(request.getProductId()).isEqualTo("product-1");
                    assertThat(request.getCampaignType()).isEqualTo(MetaCampaignType.SCALING);
                    assertThat(request.getPreset()).isEqualTo(CampaignPreset.SALES);
                    assertThat(request.getStatus()).isEqualTo(MetaRequestStatus.PENDING);
                });
        assertThat(sagaRepository.findById(accepted.sagaId()))
                .get()
                .satisfies(saga -> {
                    assertThat(saga.getSagaType()).isEqualTo(CampaignLaunchSagaService.SAGA_TYPE);
                    assertThat(saga.getCorrelationId()).isEqualTo(accepted.requestId().toString());
                    assertThat(saga.getOwnerUserId()).isEqualTo("user-1");
                    assertThat(saga.getStatus()).isEqualTo(SagaStatus.STARTED);
                });
        assertThat(outboxRepository.findAll())
                .singleElement()
                .satisfies(event -> {
                    assertThat(event.getAggregateId()).isEqualTo(accepted.requestId().toString());
                    assertThat(event.getOwnerUserId()).isEqualTo("user-1");
                    assertThat(event.getEventType()).isEqualTo(CampaignLaunchSagaService.EVENT_TYPE);
                    assertThat(event.getStatus()).isEqualTo(OutboxEventStatus.PENDING);
                    assertThat(event.getPayload()).contains(accepted.requestId().toString());
                    assertThat(event.getPayload()).contains("\"ownerUserId\":\"user-1\"");
                    assertThat(event.getPayload()).contains("\"metaAccountId\":\"27412a67-648b-4aaa-b12d-53d5a195810d\"");
                    assertThat(event.getPayload()).contains("\"brandId\":\"brand-1\"");
                    assertThat(event.getPayload()).contains("\"productId\":\"product-1\"");
                    assertThat(event.getPayload()).contains("\"campaignType\":\"SCALING\"");
                });
    }
}
