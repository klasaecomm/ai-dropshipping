package dev.aidropshipping.metaadsexchange.meta.web;

import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import lombok.RequiredArgsConstructor;
import dev.aidropshipping.metaadsexchange.meta.application.MetaAssetUploadService;
import dev.aidropshipping.metaadsexchange.security.CurrentUserProvider;
import dev.aidropshipping.metaadsexchange.web.dto.MetaAssetResponse;
import dev.aidropshipping.metaadsexchange.web.dto.MetaAssetUploadFromStorageRequest;

import java.util.UUID;

@RestController
@RequiredArgsConstructor
@RequestMapping("/api/meta/accounts/{accountId}/assets")
class MetaAssetController {

    private final MetaAssetUploadService assetUploadService;
    private final CurrentUserProvider currentUserProvider;
    private final MetaResponseMapper mapper;

    @PostMapping("/images/upload-from-storage")
    @PreAuthorize("hasAnyRole('META_ADS_ADMIN','META_ADS_BUYER')")
    ResponseEntity<MetaAssetResponse> uploadImage(
            @PathVariable UUID accountId,
            @RequestBody MetaAssetUploadFromStorageRequest request
    ) {
        return ResponseEntity.ok(mapper.toResponse(assetUploadService.uploadImage(
                accountId,
                currentUserProvider.currentUser().userId(),
                request
        )));
    }

    @PostMapping("/videos/upload-from-storage")
    @PreAuthorize("hasAnyRole('META_ADS_ADMIN','META_ADS_BUYER')")
    ResponseEntity<MetaAssetResponse> uploadVideo(
            @PathVariable UUID accountId,
            @RequestBody MetaAssetUploadFromStorageRequest request
    ) {
        return ResponseEntity.ok(mapper.toResponse(assetUploadService.uploadVideo(
                accountId,
                currentUserProvider.currentUser().userId(),
                request
        )));
    }
}
