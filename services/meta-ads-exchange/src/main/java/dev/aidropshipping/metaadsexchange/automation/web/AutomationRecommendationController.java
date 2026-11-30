package dev.aidropshipping.metaadsexchange.automation.web;

import lombok.RequiredArgsConstructor;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import dev.aidropshipping.metaadsexchange.automation.application.AutomationRecommendationService;
import dev.aidropshipping.metaadsexchange.automation.persistence.AutomationRecommendationStatus;
import dev.aidropshipping.metaadsexchange.security.CurrentUserProvider;
import dev.aidropshipping.metaadsexchange.web.dto.AutomationActionExecutionResponse;
import dev.aidropshipping.metaadsexchange.web.dto.AutomationApproveRequest;
import dev.aidropshipping.metaadsexchange.web.dto.AutomationEvaluateRequest;
import dev.aidropshipping.metaadsexchange.web.dto.AutomationRecommendationResponse;
import dev.aidropshipping.metaadsexchange.web.dto.AutomationRejectRequest;
import dev.aidropshipping.metaadsexchange.web.dto.AutomationSubmitRecommendationRequest;

import java.util.List;
import java.util.UUID;

@RestController
@RequiredArgsConstructor
@RequestMapping("/api/meta/accounts/{accountId}/automation")
class AutomationRecommendationController {

    private final AutomationRecommendationService recommendationService;
    private final CurrentUserProvider currentUserProvider;
    private final CommandCenterResponseMapper mapper;

    @PostMapping("/evaluate")
    @PreAuthorize("hasAnyRole('META_ADS_ADMIN','META_ADS_BUYER')")
    ResponseEntity<List<AutomationRecommendationResponse>> evaluate(
            @PathVariable UUID accountId,
            @RequestBody(required = false) AutomationEvaluateRequest request
    ) {
        AutomationEvaluateRequest effectiveRequest = request != null
                ? request
                : new AutomationEvaluateRequest(null, null, null, null, null, List.of(), null, null);
        return ResponseEntity.ok(recommendationService
                .evaluate(accountId, currentUserProvider.currentUser().userId(), effectiveRequest)
                .stream()
                .map(mapper::toResponse)
                .toList());
    }

    @PostMapping("/recommendations")
    @PreAuthorize("hasAnyRole('META_ADS_ADMIN','META_ADS_BUYER')")
    ResponseEntity<AutomationRecommendationResponse> submit(
            @PathVariable UUID accountId,
            @RequestBody AutomationSubmitRecommendationRequest request
    ) {
        return ResponseEntity.ok(mapper.toResponse(recommendationService.submit(
                accountId,
                currentUserProvider.currentUser().userId(),
                request
        )));
    }

    @GetMapping("/recommendations")
    @PreAuthorize("hasAnyRole('META_ADS_ADMIN','META_ADS_BUYER','META_ADS_VIEWER')")
    ResponseEntity<List<AutomationRecommendationResponse>> list(
            @PathVariable UUID accountId,
            @RequestParam(required = false) AutomationRecommendationStatus status
    ) {
        return ResponseEntity.ok(recommendationService
                .list(accountId, currentUserProvider.currentUser().userId(), status)
                .stream()
                .map(mapper::toResponse)
                .toList());
    }

    @GetMapping("/recommendations/{id}")
    @PreAuthorize("hasAnyRole('META_ADS_ADMIN','META_ADS_BUYER','META_ADS_VIEWER')")
    ResponseEntity<AutomationRecommendationResponse> get(
            @PathVariable UUID accountId,
            @PathVariable UUID id
    ) {
        return ResponseEntity.ok(mapper.toResponse(recommendationService.get(
                accountId,
                currentUserProvider.currentUser().userId(),
                id
        )));
    }

    @PostMapping("/recommendations/{id}/approve")
    @PreAuthorize("hasAnyRole('META_ADS_ADMIN','META_ADS_BUYER')")
    ResponseEntity<AutomationActionExecutionResponse> approve(
            @PathVariable UUID accountId,
            @PathVariable UUID id,
            @RequestBody(required = false) AutomationApproveRequest request
    ) {
        AutomationApproveRequest effectiveRequest = request != null
                ? request
                : new AutomationApproveRequest(null, null, List.of(), null, null, null);
        return ResponseEntity.ok(mapper.toResponse(recommendationService.approve(
                accountId,
                currentUserProvider.currentUser().userId(),
                id,
                effectiveRequest
        )));
    }

    @PostMapping("/recommendations/{id}/reject")
    @PreAuthorize("hasAnyRole('META_ADS_ADMIN','META_ADS_BUYER')")
    ResponseEntity<AutomationRecommendationResponse> reject(
            @PathVariable UUID accountId,
            @PathVariable UUID id,
            @RequestBody(required = false) AutomationRejectRequest request
    ) {
        return ResponseEntity.ok(mapper.toResponse(recommendationService.reject(
                accountId,
                currentUserProvider.currentUser().userId(),
                id,
                request
        )));
    }
}
