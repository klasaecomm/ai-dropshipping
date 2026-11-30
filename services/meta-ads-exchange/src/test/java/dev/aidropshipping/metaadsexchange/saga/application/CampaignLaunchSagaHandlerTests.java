package dev.aidropshipping.metaadsexchange.saga.application;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import dev.aidropshipping.metaadsexchange.automation.domain.CampaignPreset;
import dev.aidropshipping.metaadsexchange.meta.application.MetaAdManagementService;
import dev.aidropshipping.metaadsexchange.meta.application.MetaAdsCommand;
import dev.aidropshipping.metaadsexchange.meta.domain.MetaCampaignType;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaCampaignLaunchRequestEntity;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaCampaignLaunchRequestRepository;
import dev.aidropshipping.metaadsexchange.saga.persistence.SagaInstanceEntity;
import dev.aidropshipping.metaadsexchange.saga.persistence.SagaInstanceRepository;

import java.util.Optional;
import java.util.UUID;

import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class CampaignLaunchSagaHandlerTests {

    private final ObjectMapper objectMapper = new ObjectMapper();
    private final MetaCampaignLaunchRequestRepository requestRepository = mock(MetaCampaignLaunchRequestRepository.class);
    private final SagaInstanceRepository sagaRepository = mock(SagaInstanceRepository.class);
    private final MetaAdManagementService managementService = mock(MetaAdManagementService.class);
    private final CampaignLaunchSagaHandler handler = new CampaignLaunchSagaHandler(
            objectMapper,
            requestRepository,
            sagaRepository,
            managementService
    );

    @Test
    void ignoresDuplicateCampaignLaunchMessageWhenRequestIsAlreadyCompleted() throws Exception {
        UUID requestId = UUID.randomUUID();
        UUID sagaId = UUID.randomUUID();
        MetaCampaignLaunchRequestEntity request = MetaCampaignLaunchRequestEntity.create(
                MetaCampaignLaunchRequestEntity.MetaCampaignLaunchCreation.builder()
                        .campaignName("Already completed")
                        .ownerUserId("user-1")
                        .brandId("brand-1")
                        .productId("product-1")
                        .campaignType(MetaCampaignType.SCALING)
                        .preset(CampaignPreset.SALES)
                        .build()
        );
        request.markCompleted("campaign-1");
        SagaInstanceEntity saga = SagaInstanceEntity.start(
                CampaignLaunchSagaService.SAGA_TYPE,
                requestId.toString(),
                "user-1",
                "COMPLETED",
                "{}"
        );

        when(requestRepository.findByIdAndOwnerUserId(requestId, "user-1")).thenReturn(Optional.of(request));
        when(sagaRepository.findByIdAndOwnerUserId(sagaId, "user-1")).thenReturn(Optional.of(saga));

        handler.handle(objectMapper.writeValueAsString(new CampaignLaunchRequestedPayload(
                requestId,
                sagaId,
                "user-1",
                UUID.randomUUID(),
                "Already completed",
                "brand-1",
                "product-1",
                MetaCampaignType.SCALING,
                CampaignPreset.SALES
        )));

        verify(managementService, never()).execute(org.mockito.ArgumentMatchers.any(MetaAdsCommand.class));
    }
}
