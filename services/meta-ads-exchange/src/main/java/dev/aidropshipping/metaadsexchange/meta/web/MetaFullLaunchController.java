package dev.aidropshipping.metaadsexchange.meta.web;

import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import lombok.RequiredArgsConstructor;
import dev.aidropshipping.metaadsexchange.meta.application.MetaFullLaunchService;
import dev.aidropshipping.metaadsexchange.security.CurrentUserProvider;
import dev.aidropshipping.metaadsexchange.web.dto.MetaFullLaunchRequest;
import dev.aidropshipping.metaadsexchange.web.dto.MetaFullLaunchResponse;
import dev.aidropshipping.metaadsexchange.web.dto.MetaFullLaunchValidationResponse;

import java.util.UUID;

@RestController
@RequiredArgsConstructor
@RequestMapping("/api/meta/accounts/{accountId}/launch")
class MetaFullLaunchController {

    private final MetaFullLaunchService launchService;
    private final CurrentUserProvider currentUserProvider;
    private final MetaResponseMapper mapper;
    private final dev.aidropshipping.metaadsexchange.meta.application.MetaLaunchRecoveryService recovery;
    private final dev.aidropshipping.metaadsexchange.meta.application.MetaLaunchVerificationService verification;
    private final dev.aidropshipping.metaadsexchange.meta.application.MetaLaunchResolutionService resolution;

    @PostMapping("/full/{requestId}/resolution/prepare")
    @PreAuthorize("hasAnyRole('META_ADS_ADMIN','META_ADS_BUYER')")
    ResponseEntity<?> prepareResolution(@PathVariable UUID accountId,@PathVariable UUID requestId) throws com.facebook.ads.sdk.APIException {
        return ResponseEntity.ok().cacheControl(org.springframework.http.CacheControl.noStore())
                .body(resolution.prepare(accountId,currentUserProvider.currentUser().userId(),requestId));
    }

    @PostMapping("/full/{requestId}/resolution/accept")
    @PreAuthorize("hasAnyRole('META_ADS_ADMIN','META_ADS_BUYER')")
    ResponseEntity<?> acceptResolution(@PathVariable UUID accountId,@PathVariable UUID requestId,
            @RequestBody dev.aidropshipping.metaadsexchange.meta.application.MetaLaunchResolutionService.Acceptance input) throws com.facebook.ads.sdk.APIException {
        return ResponseEntity.ok().cacheControl(org.springframework.http.CacheControl.noStore())
                .body(resolution.accept(accountId,currentUserProvider.currentUser().userId(),requestId,input));
    }

    @GetMapping("/full/{requestId}/resolution")
    @PreAuthorize("hasAnyRole('META_ADS_ADMIN','META_ADS_BUYER','META_ADS_VIEWER')")
    ResponseEntity<?> resolution(@PathVariable UUID accountId,@PathVariable UUID requestId) {
        return ResponseEntity.ok().cacheControl(org.springframework.http.CacheControl.noStore())
                .body(new ResolutionLookup(resolution.inspect(accountId,currentUserProvider.currentUser().userId(),requestId)));
    }
    record ResolutionLookup(dev.aidropshipping.metaadsexchange.meta.application.MetaLaunchResolutionStore.Summary resolution) {}

    @GetMapping("/full/{requestId}/verification")
    @PreAuthorize("hasAnyRole('META_ADS_ADMIN','META_ADS_BUYER','META_ADS_VIEWER')")
    ResponseEntity<?> verification(@PathVariable UUID accountId, @PathVariable UUID requestId) throws com.facebook.ads.sdk.APIException {
        return ResponseEntity.ok().cacheControl(org.springframework.http.CacheControl.noStore())
                .body(verification.verify(accountId, currentUserProvider.currentUser().userId(), requestId));
    }

    @GetMapping("/full")
    @PreAuthorize("hasAnyRole('META_ADS_ADMIN','META_ADS_BUYER','META_ADS_VIEWER')")
    ResponseEntity<?> history(@PathVariable UUID accountId,
                              @org.springframework.web.bind.annotation.RequestParam(required=false) String productId,
                              @org.springframework.web.bind.annotation.RequestParam(defaultValue="0") int page,
                              @org.springframework.web.bind.annotation.RequestParam(defaultValue="20") int size) {
        return ResponseEntity.ok().cacheControl(org.springframework.http.CacheControl.noStore())
                .body(recovery.history(accountId,currentUserProvider.currentUser().userId(),productId,page,size));
    }
    @GetMapping("/full/by-key")
    @PreAuthorize("hasAnyRole('META_ADS_ADMIN','META_ADS_BUYER','META_ADS_VIEWER')")
    ResponseEntity<?> byKey(@PathVariable UUID accountId, @org.springframework.web.bind.annotation.RequestParam String idempotencyKey) {
        return ResponseEntity.ok().cacheControl(org.springframework.http.CacheControl.noStore())
                .body(recovery.lookup(accountId,currentUserProvider.currentUser().userId(),idempotencyKey));
    }
    @GetMapping("/full/{requestId}/inspection")
    @PreAuthorize("hasAnyRole('META_ADS_ADMIN','META_ADS_BUYER','META_ADS_VIEWER')")
    ResponseEntity<?> inspection(@PathVariable UUID accountId, @PathVariable UUID requestId) {
        return ResponseEntity.ok().cacheControl(org.springframework.http.CacheControl.noStore())
                .body(recovery.inspect(accountId,currentUserProvider.currentUser().userId(),requestId));
    }

    @PostMapping("/full/cancel-unaccepted")
    @PreAuthorize("hasAnyRole('META_ADS_ADMIN','META_ADS_BUYER')")
    ResponseEntity<?> cancelUnaccepted(@PathVariable UUID accountId,@RequestBody MetaFullLaunchRequest request) {
        var owner=currentUserProvider.currentUser().userId();
        var row=launchService.cancelUnaccepted(accountId,owner,request);
        return ResponseEntity.ok().cacheControl(org.springframework.http.CacheControl.noStore()).body(recovery.inspect(accountId,owner,row.getId()));
    }

    @PostMapping("/full")
    @PreAuthorize("hasAnyRole('META_ADS_ADMIN','META_ADS_BUYER')")
    ResponseEntity<MetaFullLaunchResponse> launch(
            @PathVariable UUID accountId,
            @RequestBody MetaFullLaunchRequest request
    ) {
        return ResponseEntity.ok(mapper.toResponse(launchService.launch(
                accountId,
                currentUserProvider.currentUser().userId(),
                request
        )));
    }

    @PostMapping("/full/async")
    @PreAuthorize("hasAnyRole('META_ADS_ADMIN','META_ADS_BUYER')")
    ResponseEntity<MetaFullLaunchResponse> launchAsync(
            @PathVariable UUID accountId,
            @RequestBody MetaFullLaunchRequest request
    ) {
        return ResponseEntity.accepted().body(mapper.toResponse(launchService.requestAsync(
                accountId,
                currentUserProvider.currentUser().userId(),
                request
        )));
    }

    @GetMapping("/full/{requestId}")
    @PreAuthorize("hasAnyRole('META_ADS_ADMIN','META_ADS_BUYER','META_ADS_VIEWER')")
    ResponseEntity<MetaFullLaunchResponse> status(
            @PathVariable UUID accountId,
            @PathVariable UUID requestId
    ) {
        return ResponseEntity.ok(mapper.toResponse(launchService.getRequest(
                accountId,
                currentUserProvider.currentUser().userId(),
                requestId
        )));
    }

    @PostMapping("/full/{requestId}/retry")
    @PreAuthorize("hasAnyRole('META_ADS_ADMIN','META_ADS_BUYER')")
    ResponseEntity<MetaFullLaunchResponse> retryAsync(@PathVariable UUID accountId, @PathVariable UUID requestId) {
        return ResponseEntity.accepted().body(mapper.toResponse(launchService.retryAsync(
                accountId, requestId,
                currentUserProvider.currentUser().userId()
        )));
    }

    @PostMapping("/full/validate")
    @PreAuthorize("hasAnyRole('META_ADS_ADMIN','META_ADS_BUYER','META_ADS_VIEWER')")
    ResponseEntity<MetaFullLaunchValidationResponse> validate(
            @PathVariable UUID accountId,
            @RequestBody MetaFullLaunchRequest request
    ) {
        return ResponseEntity.ok(launchService.validate(
                accountId,
                currentUserProvider.currentUser().userId(),
                request
        ));
    }
}
