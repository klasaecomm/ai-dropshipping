package dev.aidropshipping.metaadsexchange.saga.application;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import dev.aidropshipping.metaadsexchange.automation.domain.CampaignPreset;
import dev.aidropshipping.metaadsexchange.meta.domain.MetaCampaignType;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaCampaignLaunchRequestEntity;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaCampaignLaunchRequestRepository;
import dev.aidropshipping.metaadsexchange.outbox.application.TransactionalOutboxService;
import dev.aidropshipping.metaadsexchange.saga.persistence.SagaInstanceEntity;
import dev.aidropshipping.metaadsexchange.saga.persistence.SagaInstanceRepository;

@Service
@RequiredArgsConstructor
public class CampaignLaunchSagaService {

    public static final String SAGA_TYPE = "CAMPAIGN_LAUNCH";
    public static final String EVENT_TYPE = "CampaignLaunchRequested";

    private final MetaCampaignLaunchRequestRepository requestRepository;
    private final SagaInstanceRepository sagaRepository;
    private final TransactionalOutboxService outboxService;
    private final ObjectMapper objectMapper;

    @Transactional
    public CampaignLaunchAccepted requestLaunch(
            String campaignName,
            String brandId,
            String productId,
            MetaCampaignType campaignType,
            CampaignPreset preset,
            java.util.UUID metaAccountId,
            String ownerUserId
    ) {
        CampaignPreset effectivePreset = preset != null ? preset : CampaignPreset.TRAFFIC;
        MetaCampaignType effectiveCampaignType = campaignType != null ? campaignType : MetaCampaignType.TEST;
        MetaCampaignLaunchRequestEntity request = requestRepository.save(
                MetaCampaignLaunchRequestEntity.create(
                        MetaCampaignLaunchRequestEntity.MetaCampaignLaunchCreation.builder()
                                .campaignName(campaignName)
                                .ownerUserId(ownerUserId)
                                .brandId(brandId)
                                .productId(productId)
                                .campaignType(effectiveCampaignType)
                                .preset(effectivePreset)
                                .build()
                )
        );

        CampaignLaunchRequestedPayload initialPayload = new CampaignLaunchRequestedPayload(
                request.getId(),
                null,
                ownerUserId,
                metaAccountId,
                request.getCampaignName(),
                request.getBrandId(),
                request.getProductId(),
                request.getCampaignType(),
                request.getPreset()
        );
        SagaInstanceEntity saga = sagaRepository.save(SagaInstanceEntity.start(
                SAGA_TYPE,
                request.getId().toString(),
                ownerUserId,
                "REQUEST_ACCEPTED",
                toJson(initialPayload)
        ));

        CampaignLaunchRequestedPayload payload = new CampaignLaunchRequestedPayload(
                request.getId(),
                saga.getId(),
                ownerUserId,
                metaAccountId,
                request.getCampaignName(),
                request.getBrandId(),
                request.getProductId(),
                request.getCampaignType(),
                request.getPreset()
        );
        outboxService.enqueue(
                "MetaCampaignLaunchRequest",
                request.getId().toString(),
                ownerUserId,
                EVENT_TYPE,
                toJson(payload)
        );

        return new CampaignLaunchAccepted(
                request.getId(),
                saga.getId(),
                request.getCampaignName(),
                request.getBrandId(),
                request.getProductId(),
                request.getCampaignType(),
                request.getPreset(),
                request.getStatus().name()
        );
    }

    private String toJson(Object value) {
        try {
            return objectMapper.writeValueAsString(value);
        } catch (JsonProcessingException exception) {
            throw new IllegalStateException("Cannot serialize saga payload", exception);
        }
    }
}
