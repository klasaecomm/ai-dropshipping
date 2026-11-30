package dev.aidropshipping.metaadsexchange.saga.application;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;
import dev.aidropshipping.metaadsexchange.meta.application.MetaAdManagementResult;
import dev.aidropshipping.metaadsexchange.meta.application.MetaAdManagementService;
import dev.aidropshipping.metaadsexchange.meta.application.MetaAdsCommand;
import dev.aidropshipping.metaadsexchange.meta.application.MetaAdsCommandType;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaCampaignLaunchRequestEntity;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaCampaignLaunchRequestRepository;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaRequestStatus;
import dev.aidropshipping.metaadsexchange.saga.persistence.SagaInstanceEntity;
import dev.aidropshipping.metaadsexchange.saga.persistence.SagaInstanceRepository;

@Component
@RequiredArgsConstructor
class CampaignLaunchSagaHandler {

    private final ObjectMapper objectMapper;
    private final MetaCampaignLaunchRequestRepository requestRepository;
    private final SagaInstanceRepository sagaRepository;
    private final MetaAdManagementService managementService;

    @Transactional
    public void handle(String eventPayload) {
        CampaignLaunchRequestedPayload payload = readPayload(eventPayload);
        validatePayload(payload);

        MetaCampaignLaunchRequestEntity request = requestRepository.findByIdAndOwnerUserId(
                        payload.requestId(),
                        payload.ownerUserId()
                )
                .orElseThrow(() -> new IllegalStateException("Campaign launch request not found: " + payload.requestId()));
        SagaInstanceEntity saga = sagaRepository.findByIdAndOwnerUserId(
                        payload.sagaId(),
                        payload.ownerUserId()
                )
                .orElseThrow(() -> new IllegalStateException("Campaign launch saga not found: " + payload.sagaId()));

        if (request.getStatus() != MetaRequestStatus.PENDING) {
            return;
        }

        request.markProcessing();
        saga.advanceTo("CREATING_META_CAMPAIGN");

        MetaAdManagementResult result = managementService.execute(new MetaAdsCommand(
                payload.requestId().toString(),
                payload.ownerUserId(),
                "campaign-launch:" + payload.requestId(),
                payload.metaAccountId(),
                MetaAdsCommandType.CREATE_CAMPAIGN,
                payload.campaignName(),
                payload.preset(),
                null,
                null,
                null,
                null,
                java.util.List.of()
        ));
        switch (result.status()) {
            case COMPLETED -> {
                request.markCompleted(result.targetId());
                saga.complete();
            }
            case NOT_CONFIGURED, WRITE_DISABLED, FAILED, DUPLICATE -> {
                request.markFailed(result.message());
                saga.fail(result.message());
            }
        }
    }

    private static void validatePayload(CampaignLaunchRequestedPayload payload) {
        if (payload.requestId() == null) {
            throw new IllegalArgumentException("Campaign launch event requires requestId");
        }
        if (payload.sagaId() == null) {
            throw new IllegalArgumentException("Campaign launch event requires sagaId");
        }
        if (payload.ownerUserId() == null || payload.ownerUserId().isBlank()) {
            throw new IllegalArgumentException("Campaign launch event requires ownerUserId");
        }
        if (payload.metaAccountId() == null) {
            throw new IllegalArgumentException("Campaign launch event requires metaAccountId");
        }
    }

    private CampaignLaunchRequestedPayload readPayload(String eventPayload) {
        try {
            return objectMapper.readValue(eventPayload, CampaignLaunchRequestedPayload.class);
        } catch (JsonProcessingException exception) {
            throw new IllegalStateException("Cannot deserialize campaign launch event payload", exception);
        }
    }
}
