package dev.aidropshipping.metaadsexchange.meta.web;

import lombok.RequiredArgsConstructor;
import org.springframework.http.*;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.*;
import dev.aidropshipping.metaadsexchange.meta.application.MetaPartialLaunchResolutionService;
import dev.aidropshipping.metaadsexchange.security.CurrentUserProvider;
import java.util.UUID;

@RestController
@RequiredArgsConstructor
@RequestMapping("/api/meta/accounts/{accountId}/launch/full/{requestId}/partial-resolution")
class MetaPartialLaunchResolutionController {
    private final MetaPartialLaunchResolutionService resolutions;
    private final CurrentUserProvider users;
    @GetMapping
    @PreAuthorize("hasAnyRole('META_ADS_ADMIN','META_ADS_BUYER','META_ADS_VIEWER')")
    ResponseEntity<?> history(@PathVariable UUID accountId,@PathVariable UUID requestId) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(new History(resolutions.history(accountId,users.currentUser().userId(),requestId)));
    }
    @PostMapping("/prepare")
    @PreAuthorize("hasAnyRole('META_ADS_ADMIN','META_ADS_BUYER')")
    ResponseEntity<?> prepare(@PathVariable UUID accountId,@PathVariable UUID requestId,@RequestBody MetaPartialLaunchResolutionService.Selection input) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(resolutions.prepare(accountId,users.currentUser().userId(),requestId,input));
    }
    @PostMapping("/accept")
    @PreAuthorize("hasAnyRole('META_ADS_ADMIN','META_ADS_BUYER')")
    ResponseEntity<?> accept(@PathVariable UUID accountId,@PathVariable UUID requestId,@RequestBody MetaPartialLaunchResolutionService.Acceptance input) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(resolutions.accept(accountId,users.currentUser().userId(),requestId,input));
    }
    record History(java.util.List<MetaPartialLaunchResolutionService.Decision> decisions) {}
}
