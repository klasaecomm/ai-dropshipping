package dev.aidropshipping.metaadsexchange.meta.web;

import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import lombok.RequiredArgsConstructor;
import dev.aidropshipping.metaadsexchange.meta.application.MetaCreativeService;
import dev.aidropshipping.metaadsexchange.security.CurrentUserProvider;
import dev.aidropshipping.metaadsexchange.web.dto.MetaCreativeCreateRequest;
import dev.aidropshipping.metaadsexchange.web.dto.MetaCreativeResponse;

import java.util.UUID;

@RestController
@RequiredArgsConstructor
@RequestMapping("/api/meta/accounts/{accountId}/creatives")
class MetaCreativeController {

    private final MetaCreativeService creativeService;
    private final CurrentUserProvider currentUserProvider;
    private final MetaResponseMapper mapper;

    @PostMapping
    @PreAuthorize("hasAnyRole('META_ADS_ADMIN','META_ADS_BUYER')")
    ResponseEntity<MetaCreativeResponse> create(
            @PathVariable UUID accountId,
            @RequestBody MetaCreativeCreateRequest request
    ) {
        return ResponseEntity.ok(mapper.toResponse(creativeService.create(
                accountId,
                currentUserProvider.currentUser().userId(),
                request
        )));
    }
}
