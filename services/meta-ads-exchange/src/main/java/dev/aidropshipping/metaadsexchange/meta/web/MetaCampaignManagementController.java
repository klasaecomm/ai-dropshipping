package dev.aidropshipping.metaadsexchange.meta.web;

import com.facebook.ads.sdk.APIException;
import lombok.RequiredArgsConstructor;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import dev.aidropshipping.metaadsexchange.meta.application.MetaAccountCampaignManagementService;
import dev.aidropshipping.metaadsexchange.meta.application.MetaAdAppendService;
import dev.aidropshipping.metaadsexchange.meta.application.MetaAdSetAppendService;
import dev.aidropshipping.metaadsexchange.meta.application.MetaCampaignDetailsRefreshService;
import dev.aidropshipping.metaadsexchange.meta.application.MetaCampaignReadModelService;
import dev.aidropshipping.metaadsexchange.security.CurrentUserProvider;
import dev.aidropshipping.metaadsexchange.web.dto.MetaAdAppendRequest;
import dev.aidropshipping.metaadsexchange.web.dto.MetaAdManagementUpdateRequest;
import dev.aidropshipping.metaadsexchange.web.dto.MetaAdCreativeCacheResponse;
import dev.aidropshipping.metaadsexchange.web.dto.MetaAdResponse;
import dev.aidropshipping.metaadsexchange.web.dto.MetaAdSetCreateRequest;
import dev.aidropshipping.metaadsexchange.web.dto.MetaAdSetCreateResponse;
import dev.aidropshipping.metaadsexchange.web.dto.MetaAdSetManagementUpdateRequest;
import dev.aidropshipping.metaadsexchange.web.dto.MetaAdSetResponse;
import dev.aidropshipping.metaadsexchange.web.dto.MetaCampaignHierarchyAdResponse;
import dev.aidropshipping.metaadsexchange.web.dto.MetaCampaignHierarchyAdSetResponse;
import dev.aidropshipping.metaadsexchange.web.dto.MetaCampaignHierarchyResponse;
import dev.aidropshipping.metaadsexchange.web.dto.MetaCampaignManagementUpdateRequest;
import dev.aidropshipping.metaadsexchange.web.dto.MetaInsightsResponse;
import dev.aidropshipping.metaadsexchange.web.dto.MetaManagedCampaignResponse;
import dev.aidropshipping.metaadsexchange.web.dto.MetaStatusUpdateRequest;

import java.util.List;
import java.util.UUID;

@RestController
@RequiredArgsConstructor
@RequestMapping("/api/meta/accounts/{accountId}")
class MetaCampaignManagementController {

    private final MetaAccountCampaignManagementService managementService;
    private final MetaAdAppendService adAppendService;
    private final MetaAdSetAppendService adSetAppendService;
    private final MetaCampaignDetailsRefreshService detailsRefreshService;
    private final MetaCampaignReadModelService readModelService;
    private final CurrentUserProvider currentUserProvider;
    private final MetaResponseMapper mapper;

    @GetMapping("/campaigns")
    @PreAuthorize("hasAnyRole('META_ADS_ADMIN','META_ADS_BUYER','META_ADS_VIEWER')")
    ResponseEntity<List<MetaManagedCampaignResponse>> listCampaigns(@PathVariable UUID accountId) throws APIException {
        return ResponseEntity.ok(mapper.toManagedCampaignResponses(managementService.listCampaigns(
                accountId,
                currentUserProvider.currentUser().userId()
        )));
    }

    @GetMapping("/campaigns/{campaignId}")
    @PreAuthorize("hasAnyRole('META_ADS_ADMIN','META_ADS_BUYER','META_ADS_VIEWER')")
    ResponseEntity<MetaManagedCampaignResponse> getCampaign(
            @PathVariable UUID accountId,
            @PathVariable String campaignId
    ) throws APIException {
        return ResponseEntity.ok(mapper.toResponse(readModelService.getCampaign(
                accountId,
                currentUserProvider.currentUser().userId(),
                campaignId
        )));
    }

    @PostMapping("/campaigns/{campaignId}/refresh")
    @PreAuthorize("hasAnyRole('META_ADS_ADMIN','META_ADS_BUYER','META_ADS_VIEWER')")
    ResponseEntity<MetaCampaignHierarchyResponse> refreshCampaignDetails(
            @PathVariable UUID accountId,
            @PathVariable String campaignId
    ) throws APIException {
        detailsRefreshService.refresh(
                accountId,
                currentUserProvider.currentUser().userId(),
                campaignId
        );

        return hierarchy(accountId, campaignId);
    }

    @GetMapping("/campaigns/{campaignId}/hierarchy")
    @PreAuthorize("hasAnyRole('META_ADS_ADMIN','META_ADS_BUYER','META_ADS_VIEWER')")
    ResponseEntity<MetaCampaignHierarchyResponse> hierarchy(
            @PathVariable UUID accountId,
            @PathVariable String campaignId
    ) {
        var hierarchy = readModelService.getCampaignHierarchy(
                accountId,
                currentUserProvider.currentUser().userId(),
                campaignId
        );

        return ResponseEntity.ok(new MetaCampaignHierarchyResponse(
                mapper.toResponse(hierarchy.campaign()),
                hierarchy.adSets().stream()
                        .map(adSet -> new MetaCampaignHierarchyAdSetResponse(
                                mapper.toResponse(adSet.adSet()),
                                toHierarchyAds(adSet.ads())
                        ))
                        .toList(),
                toHierarchyAds(hierarchy.unassignedAds()),
                hierarchy.adSetCount(),
                hierarchy.adCount(),
                hierarchy.creativeCount(),
                hierarchy.lastSyncedAt()
        ));
    }

    @PatchMapping("/campaigns/{campaignId}")
    @PreAuthorize("hasAnyRole('META_ADS_ADMIN','META_ADS_BUYER')")
    ResponseEntity<MetaManagedCampaignResponse> updateCampaign(
            @PathVariable UUID accountId,
            @PathVariable String campaignId,
            @RequestBody MetaCampaignManagementUpdateRequest request
    ) throws APIException {
        return ResponseEntity.ok(mapper.toResponse(managementService.updateCampaign(
                accountId,
                currentUserProvider.currentUser().userId(),
                campaignId,
                request
        )));
    }

    @PatchMapping("/campaigns/{campaignId}/status")
    @PreAuthorize("hasAnyRole('META_ADS_ADMIN','META_ADS_BUYER')")
    ResponseEntity<MetaManagedCampaignResponse> updateCampaignStatus(
            @PathVariable UUID accountId,
            @PathVariable String campaignId,
            @RequestBody MetaStatusUpdateRequest request
    ) throws APIException {
        return updateCampaign(accountId, campaignId, new MetaCampaignManagementUpdateRequest(
                null,
                request.status(),
                null,
                null,
                null
        ));
    }

    @GetMapping("/campaigns/{campaignId}/adsets")
    @PreAuthorize("hasAnyRole('META_ADS_ADMIN','META_ADS_BUYER','META_ADS_VIEWER')")
    ResponseEntity<List<MetaAdSetResponse>> listCampaignAdSets(
            @PathVariable UUID accountId,
            @PathVariable String campaignId
    ) {
        return ResponseEntity.ok(mapper.toAdSetResponses(readModelService.listCampaignAdSets(
                accountId,
                currentUserProvider.currentUser().userId(),
                campaignId
        )));
    }

    @PostMapping("/campaigns/{campaignId}/adsets")
    @PreAuthorize("hasAnyRole('META_ADS_ADMIN','META_ADS_BUYER')")
    ResponseEntity<MetaAdSetCreateResponse> appendAdSet(
            @PathVariable UUID accountId,
            @PathVariable String campaignId,
            @RequestBody MetaAdSetCreateRequest request
    ) throws APIException {
        var result = adSetAppendService.create(accountId, currentUserProvider.currentUser().userId(), campaignId, request);
        return ResponseEntity.ok(new MetaAdSetCreateResponse(
                mapper.toResponse(result.adSet()),
                mapper.toAdResponses(result.ads()),
                result.failures().stream()
                        .map(failure -> new MetaAdSetCreateResponse.AdFailure(failure.name(), failure.message()))
                        .toList()));
    }

    @GetMapping("/campaigns/{campaignId}/ads")
    @PreAuthorize("hasAnyRole('META_ADS_ADMIN','META_ADS_BUYER','META_ADS_VIEWER')")
    ResponseEntity<List<MetaAdResponse>> listCampaignAds(
            @PathVariable UUID accountId,
            @PathVariable String campaignId
    ) {
        return ResponseEntity.ok(mapper.toAdResponses(readModelService.listCampaignAds(
                accountId,
                currentUserProvider.currentUser().userId(),
                campaignId
        )));
    }

    private List<MetaCampaignHierarchyAdResponse> toHierarchyAds(
            List<dev.aidropshipping.metaadsexchange.meta.application.MetaCampaignHierarchyAdSummary> ads
    ) {
        return ads.stream()
                .map(ad -> new MetaCampaignHierarchyAdResponse(
                        ad.ad().id(),
                        ad.ad().campaignId(),
                        ad.ad().adSetId(),
                        ad.ad().name(),
                        ad.ad().status(),
                        ad.ad().effectiveStatus(),
                        ad.ad().creativeId(),
                        ad.ad().creativeThumbnailUrl(),
                        ad.ad().creativeImageUrl(),
                        ad.ad().effectiveObjectStoryId(),
                        ad.ad().objectStoryId(),
                        ad.ad().linkUrl(),
                        ad.ad().objectUrl(),
                        ad.ad().previewShareableLink(),
                        ad.creative() != null ? new MetaAdCreativeCacheResponse(
                                ad.creative().id(),
                                ad.creative().pageId(),
                                ad.creative().pageName(),
                                ad.creative().format(),
                                ad.creative().headline(),
                                ad.creative().primaryText(),
                                ad.creative().description(),
                                ad.creative().cta(),
                                ad.creative().landingUrl(),
                                ad.creative().imageUrl(),
                                ad.creative().thumbnailUrl(),
                                ad.creative().videoId(),
                                ad.creative().objectStoryId(),
                                ad.creative().effectiveObjectStoryId(),
                                ad.creative().previewShareableLink(),
                                ad.creative().objectStorySpecJson(),
                                ad.creative().lastSyncedAt()
                        ) : null
                ))
                .toList();
    }

    @GetMapping("/campaign-insights")
    @PreAuthorize("hasAnyRole('META_ADS_ADMIN','META_ADS_BUYER','META_ADS_VIEWER')")
    ResponseEntity<List<MetaInsightsResponse>> listCampaignInsights(
            @PathVariable UUID accountId,
            @RequestParam(defaultValue = "last_30d") String datePreset,
            @RequestParam(defaultValue = "campaign") String level,
            @RequestParam(required = false) @org.springframework.format.annotation.DateTimeFormat(iso = org.springframework.format.annotation.DateTimeFormat.ISO.DATE) java.time.LocalDate from,
            @RequestParam(required = false) @org.springframework.format.annotation.DateTimeFormat(iso = org.springframework.format.annotation.DateTimeFormat.ISO.DATE) java.time.LocalDate to
    ) throws APIException {
        return ResponseEntity.ok(mapper.toInsightResponses(managementService.listInsights(
                accountId,
                currentUserProvider.currentUser().userId(),
                datePreset,
                level,
                from,
                to
        )));
    }

    @PatchMapping("/adsets/{adSetId}")
    @PreAuthorize("hasAnyRole('META_ADS_ADMIN','META_ADS_BUYER')")
    ResponseEntity<MetaAdSetResponse> updateAdSet(
            @PathVariable UUID accountId,
            @PathVariable String adSetId,
            @RequestBody MetaAdSetManagementUpdateRequest request
    ) throws APIException {
        return ResponseEntity.ok(mapper.toResponse(managementService.updateAdSet(
                accountId,
                currentUserProvider.currentUser().userId(),
                adSetId,
                request
        )));
    }

    @PatchMapping("/adsets/{adSetId}/status")
    @PreAuthorize("hasAnyRole('META_ADS_ADMIN','META_ADS_BUYER')")
    ResponseEntity<MetaAdSetResponse> updateAdSetStatus(
            @PathVariable UUID accountId,
            @PathVariable String adSetId,
            @RequestBody MetaStatusUpdateRequest request
    ) throws APIException {
        return updateAdSet(accountId, adSetId, new MetaAdSetManagementUpdateRequest(
                null,
                request.status(),
                null,
                null
        ));
    }

    @PostMapping("/adsets/{adSetId}/ads")
    @PreAuthorize("hasAnyRole('META_ADS_ADMIN','META_ADS_BUYER')")
    ResponseEntity<MetaAdResponse> appendAd(
            @PathVariable UUID accountId,
            @PathVariable String adSetId,
            @RequestBody MetaAdAppendRequest request
    ) throws APIException {
        return ResponseEntity.ok(mapper.toResponse(adAppendService.append(
                accountId,
                currentUserProvider.currentUser().userId(),
                adSetId,
                request
        )));
    }

    @PatchMapping("/ads/{adId}")
    @PreAuthorize("hasAnyRole('META_ADS_ADMIN','META_ADS_BUYER')")
    ResponseEntity<MetaAdResponse> updateAd(
            @PathVariable UUID accountId,
            @PathVariable String adId,
            @RequestBody MetaAdManagementUpdateRequest request
    ) throws APIException {
        return ResponseEntity.ok(mapper.toResponse(managementService.updateAd(
                accountId,
                currentUserProvider.currentUser().userId(),
                adId,
                request
        )));
    }

    @PatchMapping("/ads/{adId}/status")
    @PreAuthorize("hasAnyRole('META_ADS_ADMIN','META_ADS_BUYER')")
    ResponseEntity<MetaAdResponse> updateAdStatus(
            @PathVariable UUID accountId,
            @PathVariable String adId,
            @RequestBody MetaStatusUpdateRequest request
    ) throws APIException {
        return updateAd(accountId, adId, new MetaAdManagementUpdateRequest(null, request.status(), null, null, null, null, null));
    }
}
