package dev.aidropshipping.metaadsexchange.meta.web;

import lombok.RequiredArgsConstructor;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import dev.aidropshipping.metaadsexchange.meta.application.MetaInstantExperienceService;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaInstantExperienceEntity;
import dev.aidropshipping.metaadsexchange.security.CurrentUserProvider;
import dev.aidropshipping.metaadsexchange.web.dto.MetaInstantExperienceCreateRequest;
import dev.aidropshipping.metaadsexchange.web.dto.MetaInstantExperienceResponse;

import java.util.List;
import java.util.UUID;

@RestController
@RequiredArgsConstructor
@RequestMapping("/api/meta/accounts/{accountId}/instant-experiences")
class MetaInstantExperienceController {

    private final MetaInstantExperienceService service;
    private final CurrentUserProvider currentUserProvider;

    @GetMapping
    @PreAuthorize("hasAnyRole('META_ADS_ADMIN','META_ADS_BUYER','META_ADS_VIEWER')")
    ResponseEntity<List<MetaInstantExperienceResponse>> list(@PathVariable UUID accountId) {
        return ResponseEntity.ok(service.list(accountId, currentUserProvider.currentUser().userId()).stream()
                .map(MetaInstantExperienceController::toResponse)
                .toList());
    }

    @PostMapping
    @PreAuthorize("hasAnyRole('META_ADS_ADMIN','META_ADS_BUYER')")
    ResponseEntity<MetaInstantExperienceResponse> create(
            @PathVariable UUID accountId,
            @RequestBody MetaInstantExperienceCreateRequest request
    ) {
        return ResponseEntity.ok(toResponse(service.create(
                accountId,
                currentUserProvider.currentUser().userId(),
                request
        )));
    }

    private static MetaInstantExperienceResponse toResponse(MetaInstantExperienceEntity experience) {
        return new MetaInstantExperienceResponse(
                experience.getId(),
                experience.getMetaAccountId(),
                experience.getPageId(),
                experience.getMetaCanvasId(),
                experience.getName(),
                experience.getBackgroundColor(),
                experience.getPublished(),
                experience.getHidden(),
                experience.getElementIdsJson(),
                experience.getStatus().name(),
                experience.getLastError(),
                experience.getCreatedAt(),
                experience.getUpdatedAt()
        );
    }
}
