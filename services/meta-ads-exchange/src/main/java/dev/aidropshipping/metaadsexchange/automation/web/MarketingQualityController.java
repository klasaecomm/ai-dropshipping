package dev.aidropshipping.metaadsexchange.automation.web;

import lombok.RequiredArgsConstructor;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import dev.aidropshipping.metaadsexchange.automation.application.MarketingQualityService;
import dev.aidropshipping.metaadsexchange.security.CurrentUserProvider;
import dev.aidropshipping.metaadsexchange.web.dto.MarketingCohortRequest;
import dev.aidropshipping.metaadsexchange.web.dto.MarketingCohortResponse;
import dev.aidropshipping.metaadsexchange.web.dto.MarketingQualitySnapshotRequest;
import dev.aidropshipping.metaadsexchange.web.dto.MarketingQualitySnapshotResponse;

import java.util.UUID;

@RestController
@RequiredArgsConstructor
@RequestMapping("/api/meta/accounts/{accountId}/quality")
class MarketingQualityController {

    private final MarketingQualityService qualityService;
    private final dev.aidropshipping.metaadsexchange.automation.application.MarketingQualityRefreshService refreshService;
    private final CurrentUserProvider currentUserProvider;
    private final CommandCenterResponseMapper mapper;

    @PostMapping("/snapshots")
    @PreAuthorize("hasAnyRole('META_ADS_ADMIN','META_ADS_BUYER','META_ADS_SYSTEM')")
    ResponseEntity<MarketingQualitySnapshotResponse> ingestSnapshot(
            @PathVariable UUID accountId,
            @RequestBody MarketingQualitySnapshotRequest request
    ) {
        if (request.qualityEvidence() != null)
            throw new IllegalArgumentException("Verified quality evidence must be refreshed from its server sources");
        return ResponseEntity.ok(mapper.toResponse(qualityService.ingestSnapshot(
                accountId,
                currentUserProvider.currentUser().userId(),
                request
        )));
    }

    @PostMapping("/refresh")
    @PreAuthorize("hasAnyRole('META_ADS_ADMIN','META_ADS_BUYER','META_ADS_SYSTEM')")
    ResponseEntity<dev.aidropshipping.metaadsexchange.automation.application.MarketingQualityRefreshService.Result> refresh(
            @PathVariable UUID accountId, @RequestBody(required = false) RefreshRequest request) {
        return ResponseEntity.ok(refreshService.refresh(accountId, currentUserProvider.currentUser().userId(),
                request == null ? null : request.from(), request == null ? null : request.to()));
    }
    record RefreshRequest(java.time.LocalDate from, java.time.LocalDate to) {}

    @PostMapping("/cohorts")
    @PreAuthorize("hasAnyRole('META_ADS_ADMIN','META_ADS_BUYER','META_ADS_SYSTEM')")
    ResponseEntity<MarketingCohortResponse> ingestCohort(
            @PathVariable UUID accountId,
            @RequestBody MarketingCohortRequest request
    ) {
        return ResponseEntity.ok(mapper.toResponse(qualityService.ingestCohort(
                accountId,
                currentUserProvider.currentUser().userId(),
                request
        )));
    }
}
