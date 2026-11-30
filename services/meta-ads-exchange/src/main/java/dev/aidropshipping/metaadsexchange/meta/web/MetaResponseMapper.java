package dev.aidropshipping.metaadsexchange.meta.web;

import org.mapstruct.Mapper;
import org.mapstruct.Mapping;
import dev.aidropshipping.metaadsexchange.meta.application.MetaAdSetSummary;
import dev.aidropshipping.metaadsexchange.meta.application.MetaAdSummary;
import dev.aidropshipping.metaadsexchange.meta.application.MetaCampaignSummary;
import dev.aidropshipping.metaadsexchange.meta.application.MetaInsightsSummary;
import dev.aidropshipping.metaadsexchange.meta.application.MetaManagedCampaignSummary;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAccountEntity;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAssetEntity;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaCampaignLaunchRequestEntity;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaCreativeEntity;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaFullLaunchRequestEntity;
import dev.aidropshipping.metaadsexchange.saga.application.CampaignLaunchAccepted;
import dev.aidropshipping.metaadsexchange.web.dto.MetaAccountResponse;
import dev.aidropshipping.metaadsexchange.web.dto.MetaAdResponse;
import dev.aidropshipping.metaadsexchange.web.dto.MetaAdSetResponse;
import dev.aidropshipping.metaadsexchange.web.dto.MetaAssetResponse;
import dev.aidropshipping.metaadsexchange.web.dto.MetaCampaignLaunchAcceptedResponse;
import dev.aidropshipping.metaadsexchange.web.dto.MetaCampaignLaunchRequestStatusResponse;
import dev.aidropshipping.metaadsexchange.web.dto.MetaCampaignResponse;
import dev.aidropshipping.metaadsexchange.web.dto.MetaCreativeResponse;
import dev.aidropshipping.metaadsexchange.web.dto.MetaFullLaunchResponse;
import dev.aidropshipping.metaadsexchange.web.dto.MetaInsightsResponse;
import dev.aidropshipping.metaadsexchange.web.dto.MetaManagedCampaignResponse;

import java.util.List;

@Mapper(componentModel = "spring")
public interface MetaResponseMapper {

    MetaCampaignResponse toResponse(MetaCampaignSummary campaign);

    List<MetaCampaignResponse> toCampaignResponses(List<MetaCampaignSummary> campaigns);

    MetaManagedCampaignResponse toResponse(MetaManagedCampaignSummary campaign);

    List<MetaManagedCampaignResponse> toManagedCampaignResponses(List<MetaManagedCampaignSummary> campaigns);

    MetaAdSetResponse toResponse(MetaAdSetSummary adSet);

    List<MetaAdSetResponse> toAdSetResponses(List<MetaAdSetSummary> adSets);

    MetaAdResponse toResponse(MetaAdSummary ad);

    List<MetaAdResponse> toAdResponses(List<MetaAdSummary> ads);

    MetaInsightsResponse toResponse(MetaInsightsSummary insights);

    List<MetaInsightsResponse> toInsightResponses(List<MetaInsightsSummary> insights);

    MetaCampaignLaunchAcceptedResponse toResponse(CampaignLaunchAccepted accepted);

    @Mapping(target = "requestId", source = "id")
    @Mapping(target = "status", expression = "java(request.getStatus().name())")
    MetaCampaignLaunchRequestStatusResponse toResponse(MetaCampaignLaunchRequestEntity request);

    @Mapping(target = "status", expression = "java(account.getStatus().name())")
    @Mapping(target = "tokenStatus", expression = "java(account.getTokenStatus().name())")
    MetaAccountResponse toResponse(MetaAccountEntity account);

    List<MetaAccountResponse> toAccountResponses(List<MetaAccountEntity> accounts);

    @Mapping(target = "type", expression = "java(asset.getType().name())")
    @Mapping(target = "status", expression = "java(asset.getStatus().name())")
    MetaAssetResponse toResponse(MetaAssetEntity asset);

    @Mapping(target = "status", expression = "java(creative.getStatus().name())")
    @Mapping(target = "format", expression = "java(creative.getFormat().name())")
    MetaCreativeResponse toResponse(MetaCreativeEntity creative);

    @Mapping(target = "requestId", source = "id")
    @Mapping(target = "status", expression = "java(request.getStatus().name())")
    @Mapping(target = "currentStep", expression = "java(request.getCurrentStep() != null ? request.getCurrentStep().name() : null)")
    @Mapping(target = "compensationStatus", expression = "java(request.getCompensationStatus() != null ? request.getCompensationStatus().name() : null)")
    MetaFullLaunchResponse toResponse(MetaFullLaunchRequestEntity request);
}
