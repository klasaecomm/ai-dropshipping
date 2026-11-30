package dev.aidropshipping.metaadsexchange.meta.web;

import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import lombok.RequiredArgsConstructor;
import dev.aidropshipping.metaadsexchange.meta.application.MetaAccountService;
import dev.aidropshipping.metaadsexchange.security.CurrentUserProvider;
import dev.aidropshipping.metaadsexchange.web.dto.MetaAccountCreateRequest;
import dev.aidropshipping.metaadsexchange.web.dto.MetaAccountResponse;
import dev.aidropshipping.metaadsexchange.web.dto.MetaAccountUpdateRequest;

import java.util.List;
import java.util.UUID;

@RestController
@RequiredArgsConstructor
@RequestMapping("/api/meta/accounts")
class MetaAccountController {

    private final MetaAccountService accountService;
    private final CurrentUserProvider currentUserProvider;
    private final MetaResponseMapper mapper;
    private final dev.aidropshipping.metaadsexchange.meta.application.MetaPagePromotionService pagePromotion;
    private final dev.aidropshipping.metaadsexchange.meta.application.MetaPageAccessService pageAccess;

    @PostMapping
    @PreAuthorize("hasRole('META_ADS_ADMIN')")
    ResponseEntity<MetaAccountResponse> create(@RequestBody MetaAccountCreateRequest request) {
        return ResponseEntity.status(HttpStatus.CREATED)
                .body(mapper.toResponse(accountService.create(currentUserProvider.currentUser().userId(), request)));
    }

    @GetMapping
    @PreAuthorize("hasAnyRole('META_ADS_ADMIN','META_ADS_BUYER','META_ADS_VIEWER')")
    ResponseEntity<List<MetaAccountResponse>> list() {
        return ResponseEntity.ok(mapper.toAccountResponses(
                accountService.list(currentUserProvider.currentUser().userId())
        ));
    }

    @GetMapping("/{id}")
    @PreAuthorize("hasAnyRole('META_ADS_ADMIN','META_ADS_BUYER','META_ADS_VIEWER')")
    ResponseEntity<MetaAccountResponse> get(@PathVariable UUID id) {
        return ResponseEntity.ok(mapper.toResponse(accountService.get(id, currentUserProvider.currentUser().userId())));
    }

    @GetMapping("/{id}/page-promotion")
    @PreAuthorize("hasAnyRole('META_ADS_ADMIN','META_ADS_BUYER','META_ADS_VIEWER')")
    ResponseEntity<?> pagePromotion(@PathVariable UUID id,
            @org.springframework.web.bind.annotation.RequestParam(required = false) String pageId) {
        // Bez pageId: Strona konta; z pageId (np. Strona marki produktu) — czy token konta może z niej reklamować.
        var account=accountService.getForRemoteCall(id,currentUserProvider.currentUser().userId());
        return ResponseEntity.ok().cacheControl(org.springframework.http.CacheControl.noStore()).body(pagePromotion.check(account,pageId));
    }

    @PostMapping("/{id}/page-access")
    @PreAuthorize("hasRole('META_ADS_ADMIN')")
    ResponseEntity<?> ensurePageAccess(@PathVariable UUID id,
            @org.springframework.web.bind.annotation.RequestParam String pageId) {
        var account = accountService.getForRemoteCall(id, currentUserProvider.currentUser().userId());
        return ResponseEntity.ok().cacheControl(org.springframework.http.CacheControl.noStore()).body(pageAccess.ensure(account, pageId));
    }

    @PatchMapping("/{id}")
    @PreAuthorize("hasRole('META_ADS_ADMIN')")
    ResponseEntity<MetaAccountResponse> update(
            @PathVariable UUID id,
            @RequestBody MetaAccountUpdateRequest request) {
        return ResponseEntity.ok(mapper.toResponse(
                accountService.update(id, currentUserProvider.currentUser().userId(), request)
        ));
    }

    @PostMapping("/{id}/health-check")
    @PreAuthorize("hasRole('META_ADS_ADMIN')")
    ResponseEntity<MetaAccountResponse> healthCheck(@PathVariable UUID id) {
        return ResponseEntity.ok(mapper.toResponse(
                accountService.healthCheck(id, currentUserProvider.currentUser().userId())
        ));
    }

    @DeleteMapping("/{id}")
    @PreAuthorize("hasRole('META_ADS_ADMIN')")
    ResponseEntity<Void> deactivate(@PathVariable UUID id) {
        accountService.deactivate(id, currentUserProvider.currentUser().userId());
        return ResponseEntity.noContent().build();
    }
}
