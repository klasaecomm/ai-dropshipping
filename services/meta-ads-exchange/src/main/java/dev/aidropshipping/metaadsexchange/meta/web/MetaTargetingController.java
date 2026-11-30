package dev.aidropshipping.metaadsexchange.meta.web;

import com.facebook.ads.sdk.APIException;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import lombok.RequiredArgsConstructor;
import dev.aidropshipping.metaadsexchange.meta.application.MetaTargetingSearchService;
import dev.aidropshipping.metaadsexchange.security.CurrentUserProvider;
import dev.aidropshipping.metaadsexchange.web.dto.MetaTargetingSearchResponse;

import java.util.List;
import java.util.UUID;

@RestController
@RequiredArgsConstructor
@RequestMapping("/api/meta/accounts/{accountId}/targeting")
class MetaTargetingController {

    private final MetaTargetingSearchService searchService;
    private final CurrentUserProvider currentUserProvider;

    @GetMapping("/search")
    @PreAuthorize("hasAnyRole('META_ADS_ADMIN','META_ADS_BUYER','META_ADS_VIEWER')")
    ResponseEntity<List<MetaTargetingSearchResponse>> search(
            @PathVariable UUID accountId,
            @RequestParam String type,
            @RequestParam("q") String query
    ) throws APIException {
        return ResponseEntity.ok(searchService.search(
                accountId,
                currentUserProvider.currentUser().userId(),
                type,
                query
        ));
    }
}
