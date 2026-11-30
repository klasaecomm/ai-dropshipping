package dev.aidropshipping.metaadsexchange.automation.web;

import lombok.RequiredArgsConstructor;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageRequest;
import org.springframework.data.domain.Sort;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import dev.aidropshipping.metaadsexchange.automation.application.CommandCenterDashboardService;
import dev.aidropshipping.metaadsexchange.automation.application.MarketingQualityService;
import dev.aidropshipping.metaadsexchange.meta.application.MetaCampaignReadModelService;
import dev.aidropshipping.metaadsexchange.meta.web.MetaResponseMapper;
import dev.aidropshipping.metaadsexchange.security.CurrentUserProvider;
import dev.aidropshipping.metaadsexchange.web.dto.CommandCenterOverviewResponse;
import dev.aidropshipping.metaadsexchange.web.dto.MarketingCohortResponse;
import dev.aidropshipping.metaadsexchange.web.dto.MarketingQualitySnapshotResponse;
import dev.aidropshipping.metaadsexchange.web.dto.MetaAdSetResponse;
import dev.aidropshipping.metaadsexchange.web.dto.MetaManagedCampaignResponse;
import dev.aidropshipping.metaadsexchange.web.dto.PageResponse;

import java.time.LocalDate;
import java.util.List;
import java.util.UUID;

@RestController
@RequiredArgsConstructor
@RequestMapping("/api/meta/accounts/{accountId}/command-center")
class CommandCenterController {

    private final CommandCenterDashboardService dashboardService;
    private final MarketingQualityService qualityService;
    private final MetaCampaignReadModelService campaignReadModelService;
    private final CurrentUserProvider currentUserProvider;
    private final CommandCenterResponseMapper commandCenterMapper;
    private final MetaResponseMapper metaMapper;

    @GetMapping("/overview")
    @PreAuthorize("hasAnyRole('META_ADS_ADMIN','META_ADS_BUYER','META_ADS_VIEWER')")
    ResponseEntity<CommandCenterOverviewResponse> overview(
            @PathVariable UUID accountId,
            @RequestParam(required = false) LocalDate dateFrom,
            @RequestParam(required = false) LocalDate dateTo
    ) {
        return ResponseEntity.ok(dashboardService.overview(
                accountId,
                currentUserProvider.currentUser().userId(),
                dateFrom,
                dateTo
        ));
    }

    @GetMapping("/campaigns")
    @PreAuthorize("hasAnyRole('META_ADS_ADMIN','META_ADS_BUYER','META_ADS_VIEWER')")
    ResponseEntity<PageResponse<MetaManagedCampaignResponse>> campaigns(
            @PathVariable UUID accountId,
            @RequestParam(defaultValue = "0") int page,
            @RequestParam(defaultValue = "20") int size,
            @RequestParam(required = false) String search,
            @RequestParam(required = false) String status,
            @RequestParam(required = false) String effectiveStatus
    ) {
        Page<dev.aidropshipping.metaadsexchange.meta.application.MetaManagedCampaignSummary> summaries =
                campaignReadModelService.listCampaigns(
                accountId,
                currentUserProvider.currentUser().userId(),
                search,
                status,
                effectiveStatus,
                pageRequest(page, size)
        );
        return ResponseEntity.ok(pageResponse(
                summaries,
                metaMapper.toManagedCampaignResponses(summaries.getContent())
        ));
    }

    @GetMapping("/adsets")
    @PreAuthorize("hasAnyRole('META_ADS_ADMIN','META_ADS_BUYER','META_ADS_VIEWER')")
    ResponseEntity<PageResponse<MetaAdSetResponse>> adsets(
            @PathVariable UUID accountId,
            @RequestParam(defaultValue = "0") int page,
            @RequestParam(defaultValue = "20") int size,
            @RequestParam(required = false) String search,
            @RequestParam(required = false) String campaignId,
            @RequestParam(required = false) String status,
            @RequestParam(required = false) String effectiveStatus
    ) {
        Page<dev.aidropshipping.metaadsexchange.meta.application.MetaAdSetSummary> summaries =
                campaignReadModelService.listAdSets(
                accountId,
                currentUserProvider.currentUser().userId(),
                search,
                campaignId,
                status,
                effectiveStatus,
                pageRequest(page, size)
        );
        return ResponseEntity.ok(pageResponse(
                summaries,
                metaMapper.toAdSetResponses(summaries.getContent())
        ));
    }

    @GetMapping("/quality")
    @PreAuthorize("hasAnyRole('META_ADS_ADMIN','META_ADS_BUYER','META_ADS_VIEWER')")
    ResponseEntity<List<MarketingQualitySnapshotResponse>> quality(
            @PathVariable UUID accountId,
            @RequestParam(required = false) LocalDate dateFrom,
            @RequestParam(required = false) LocalDate dateTo
    ) {
        return ResponseEntity.ok(qualityService
                .listSnapshots(accountId, currentUserProvider.currentUser().userId(), dateFrom, dateTo)
                .stream()
                .map(commandCenterMapper::toResponse)
                .toList());
    }

    @GetMapping("/cohorts")
    @PreAuthorize("hasAnyRole('META_ADS_ADMIN','META_ADS_BUYER','META_ADS_VIEWER')")
    ResponseEntity<List<MarketingCohortResponse>> cohorts(
            @PathVariable UUID accountId,
            @RequestParam(required = false) LocalDate dateFrom,
            @RequestParam(required = false) LocalDate dateTo
    ) {
        return ResponseEntity.ok(qualityService
                .listCohorts(accountId, currentUserProvider.currentUser().userId(), dateFrom, dateTo)
                .stream()
                .map(commandCenterMapper::toResponse)
                .toList());
    }

    private static PageRequest pageRequest(int page, int size) {
        int sanitizedPage = Math.max(page, 0);
        int sanitizedSize = Math.min(Math.max(size, 1), 100);
        return PageRequest.of(
                sanitizedPage,
                sanitizedSize,
                Sort.by(Sort.Direction.DESC, "lastSyncedAt")
        );
    }

    private static <T> PageResponse<T> pageResponse(Page<?> page, List<T> items) {
        return new PageResponse<>(
                items,
                page.getNumber(),
                page.getSize(),
                page.getTotalElements(),
                page.getTotalPages(),
                page.isFirst(),
                page.isLast()
        );
    }
}
