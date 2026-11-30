package dev.aidropshipping.metaadsexchange.automation.web;

import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import dev.aidropshipping.metaadsexchange.automation.application.AutomationPolicyService;
import dev.aidropshipping.metaadsexchange.security.CurrentUserProvider;
import dev.aidropshipping.metaadsexchange.web.dto.AutomationPolicyRequest;
import dev.aidropshipping.metaadsexchange.web.dto.AutomationPolicyResponse;

import java.util.List;
import java.util.UUID;

@RestController
@RequiredArgsConstructor
@RequestMapping("/api/meta/accounts/{accountId}/automation/policies")
class AutomationPolicyController {

    private final AutomationPolicyService policyService;
    private final CurrentUserProvider currentUserProvider;
    private final CommandCenterResponseMapper mapper;

    @GetMapping
    @PreAuthorize("hasAnyRole('META_ADS_ADMIN','META_ADS_BUYER','META_ADS_VIEWER')")
    ResponseEntity<List<AutomationPolicyResponse>> list(@PathVariable UUID accountId) {
        return ResponseEntity.ok(policyService
                .list(accountId, currentUserProvider.currentUser().userId())
                .stream()
                .map(mapper::toResponse)
                .toList());
    }

    @GetMapping("/{policyId}")
    @PreAuthorize("hasAnyRole('META_ADS_ADMIN','META_ADS_BUYER','META_ADS_VIEWER')")
    ResponseEntity<AutomationPolicyResponse> get(
            @PathVariable UUID accountId,
            @PathVariable UUID policyId
    ) {
        return ResponseEntity.ok(mapper.toResponse(policyService.get(
                accountId,
                currentUserProvider.currentUser().userId(),
                policyId
        )));
    }

    @PostMapping
    @PreAuthorize("hasRole('META_ADS_ADMIN')")
    ResponseEntity<AutomationPolicyResponse> create(
            @PathVariable UUID accountId,
            @RequestBody AutomationPolicyRequest request
    ) {
        return ResponseEntity.status(HttpStatus.CREATED).body(mapper.toResponse(policyService.create(
                accountId,
                currentUserProvider.currentUser().userId(),
                request
        )));
    }

    @PatchMapping("/{policyId}")
    @PreAuthorize("hasRole('META_ADS_ADMIN')")
    ResponseEntity<AutomationPolicyResponse> update(
            @PathVariable UUID accountId,
            @PathVariable UUID policyId,
            @RequestBody AutomationPolicyRequest request
    ) {
        return ResponseEntity.ok(mapper.toResponse(policyService.update(
                accountId,
                currentUserProvider.currentUser().userId(),
                policyId,
                request
        )));
    }

    @PostMapping("/{policyId}/enable")
    @PreAuthorize("hasRole('META_ADS_ADMIN')")
    ResponseEntity<AutomationPolicyResponse> enable(
            @PathVariable UUID accountId,
            @PathVariable UUID policyId
    ) {
        return ResponseEntity.ok(mapper.toResponse(policyService.enable(
                accountId,
                currentUserProvider.currentUser().userId(),
                policyId
        )));
    }

    @PostMapping("/{policyId}/disable")
    @PreAuthorize("hasRole('META_ADS_ADMIN')")
    ResponseEntity<AutomationPolicyResponse> disable(
            @PathVariable UUID accountId,
            @PathVariable UUID policyId
    ) {
        return ResponseEntity.ok(mapper.toResponse(policyService.disable(
                accountId,
                currentUserProvider.currentUser().userId(),
                policyId
        )));
    }

    @DeleteMapping("/{policyId}")
    @PreAuthorize("hasRole('META_ADS_ADMIN')")
    ResponseEntity<Void> delete(
            @PathVariable UUID accountId,
            @PathVariable UUID policyId
    ) {
        policyService.delete(accountId, currentUserProvider.currentUser().userId(), policyId);
        return ResponseEntity.noContent().build();
    }
}
