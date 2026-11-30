package dev.aidropshipping.metaadsexchange.meta.web;

import lombok.RequiredArgsConstructor;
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
import dev.aidropshipping.metaadsexchange.meta.application.MetaAudienceService;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAudienceEntity;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAudienceUserUploadEntity;
import dev.aidropshipping.metaadsexchange.security.CurrentUserProvider;
import dev.aidropshipping.metaadsexchange.web.dto.MetaAudienceResponse;
import dev.aidropshipping.metaadsexchange.web.dto.MetaAudienceUpdateRequest;
import dev.aidropshipping.metaadsexchange.web.dto.MetaAudienceUserUploadRequest;
import dev.aidropshipping.metaadsexchange.web.dto.MetaAudienceUserUploadResponse;
import dev.aidropshipping.metaadsexchange.web.dto.MetaCustomAudienceCreateRequest;
import dev.aidropshipping.metaadsexchange.web.dto.MetaLookalikeAudienceBatchCreateRequest;
import dev.aidropshipping.metaadsexchange.web.dto.MetaLookalikeAudienceCreateRequest;

import java.util.List;
import java.util.UUID;

@RestController
@RequiredArgsConstructor
@RequestMapping("/api/meta/accounts/{accountId}/audiences")
class MetaAudienceController {

    private final MetaAudienceService audienceService;
    private final CurrentUserProvider currentUserProvider;

    @GetMapping
    @PreAuthorize("hasAnyRole('META_ADS_ADMIN','META_ADS_BUYER','META_ADS_VIEWER')")
    ResponseEntity<List<MetaAudienceResponse>> list(@PathVariable UUID accountId) {
        return ResponseEntity.ok(audienceService.list(accountId, currentUserProvider.currentUser().userId()).stream()
                .map(MetaAudienceController::toResponse)
                .toList());
    }

    @PostMapping("/custom")
    @PreAuthorize("hasAnyRole('META_ADS_ADMIN','META_ADS_BUYER')")
    ResponseEntity<MetaAudienceResponse> createCustom(
            @PathVariable UUID accountId,
            @RequestBody MetaCustomAudienceCreateRequest request
    ) {
        return ResponseEntity.ok(toResponse(audienceService.createCustom(
                accountId,
                currentUserProvider.currentUser().userId(),
                request
        )));
    }

    @PostMapping("/lookalike")
    @PreAuthorize("hasAnyRole('META_ADS_ADMIN','META_ADS_BUYER')")
    ResponseEntity<MetaAudienceResponse> createLookalike(
            @PathVariable UUID accountId,
            @RequestBody MetaLookalikeAudienceCreateRequest request
    ) {
        return ResponseEntity.ok(toResponse(audienceService.createLookalike(
                accountId,
                currentUserProvider.currentUser().userId(),
                request
        )));
    }

    @PostMapping("/lookalike/batch")
    @PreAuthorize("hasAnyRole('META_ADS_ADMIN','META_ADS_BUYER')")
    ResponseEntity<List<MetaAudienceResponse>> createLookalikeBatch(
            @PathVariable UUID accountId,
            @RequestBody MetaLookalikeAudienceBatchCreateRequest request
    ) {
        return ResponseEntity.ok(audienceService.createLookalikeBatch(
                        accountId,
                        currentUserProvider.currentUser().userId(),
                        request
                ).stream()
                .map(MetaAudienceController::toResponse)
                .toList());
    }

    @PatchMapping("/{audienceId}")
    @PreAuthorize("hasAnyRole('META_ADS_ADMIN','META_ADS_BUYER')")
    ResponseEntity<MetaAudienceResponse> update(
            @PathVariable UUID accountId,
            @PathVariable String audienceId,
            @RequestBody MetaAudienceUpdateRequest request
    ) {
        return ResponseEntity.ok(toResponse(audienceService.update(
                accountId,
                currentUserProvider.currentUser().userId(),
                audienceId,
                request
        )));
    }

    @PostMapping("/{audienceId}/sync")
    @PreAuthorize("hasAnyRole('META_ADS_ADMIN','META_ADS_BUYER','META_ADS_VIEWER')")
    ResponseEntity<MetaAudienceResponse> sync(
            @PathVariable UUID accountId,
            @PathVariable String audienceId
    ) {
        return ResponseEntity.ok(toResponse(audienceService.sync(
                accountId,
                currentUserProvider.currentUser().userId(),
                audienceId
        )));
    }

    @DeleteMapping("/{audienceId}")
    @PreAuthorize("hasAnyRole('META_ADS_ADMIN','META_ADS_BUYER')")
    ResponseEntity<MetaAudienceResponse> delete(
            @PathVariable UUID accountId,
            @PathVariable String audienceId
    ) {
        return ResponseEntity.ok(toResponse(audienceService.delete(
                accountId,
                currentUserProvider.currentUser().userId(),
                audienceId
        )));
    }

    @PostMapping("/{audienceId}/users")
    @PreAuthorize("hasAnyRole('META_ADS_ADMIN','META_ADS_BUYER','META_ADS_SYSTEM')")
    ResponseEntity<MetaAudienceUserUploadResponse> uploadUsers(
            @PathVariable UUID accountId,
            @PathVariable String audienceId,
            @RequestBody MetaAudienceUserUploadRequest request
    ) {
        return ResponseEntity.ok(toResponse(audienceService.uploadUsers(
                accountId,
                currentUserProvider.currentUser().userId(),
                audienceId,
                request
        )));
    }

    private static MetaAudienceResponse toResponse(MetaAudienceEntity audience) {
        return new MetaAudienceResponse(
                audience.getId(),
                audience.getMetaAccountId(),
                audience.getMetaAudienceId(),
                audience.getName(),
                audience.getDescription(),
                audience.getAudienceType().name(),
                audience.getSubtype(),
                audience.getSourceAudienceId(),
                audience.getCountry(),
                audience.getRatio(),
                audience.getRetentionDays(),
                audience.getOperationStatus(),
                audience.getDeliveryStatus(),
                audience.getApproximateCount(),
                audience.getStatus().name(),
                audience.getLastError(),
                audience.getLastSyncedAt(),
                audience.getDeletedAt(),
                audience.getCreatedAt(),
                audience.getUpdatedAt()
        );
    }

    private static MetaAudienceUserUploadResponse toResponse(MetaAudienceUserUploadEntity upload) {
        return new MetaAudienceUserUploadResponse(
                upload.getId(),
                upload.getMetaAccountId(),
                upload.getMetaAudienceId(),
                upload.getSchemaFields(),
                upload.getUserCount(),
                upload.getStatus().name(),
                upload.getResponsePayload(),
                upload.getLastError(),
                upload.getCreatedAt(),
                upload.getUpdatedAt()
        );
    }
}
