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
import dev.aidropshipping.metaadsexchange.meta.application.MetaCatalogService;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaCatalogEntity;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaCatalogProductBatchEntity;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaCatalogProductEntity;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaProductFeedEntity;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaProductFeedUploadEntity;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaProductSetEntity;
import dev.aidropshipping.metaadsexchange.productcatalog.MetaCatalogProductFromSupabaseService;
import dev.aidropshipping.metaadsexchange.security.CurrentUserProvider;
import dev.aidropshipping.metaadsexchange.web.dto.MetaCatalogCreateRequest;
import dev.aidropshipping.metaadsexchange.web.dto.MetaCatalogProductBatchRequest;
import dev.aidropshipping.metaadsexchange.web.dto.MetaCatalogProductBatchResponse;
import dev.aidropshipping.metaadsexchange.web.dto.MetaCatalogProductCreateRequest;
import dev.aidropshipping.metaadsexchange.web.dto.MetaCatalogProductResponse;
import dev.aidropshipping.metaadsexchange.web.dto.MetaCatalogResponse;
import dev.aidropshipping.metaadsexchange.web.dto.MetaCatalogUpdateRequest;
import dev.aidropshipping.metaadsexchange.web.dto.MetaProductFeedCreateRequest;
import dev.aidropshipping.metaadsexchange.web.dto.MetaProductFeedResponse;
import dev.aidropshipping.metaadsexchange.web.dto.MetaProductFeedUploadResponse;
import dev.aidropshipping.metaadsexchange.web.dto.MetaProductSetCreateRequest;
import dev.aidropshipping.metaadsexchange.web.dto.MetaProductSetResponse;

import java.util.List;
import java.util.UUID;

@RestController
@RequiredArgsConstructor
@RequestMapping("/api/meta/accounts/{accountId}/catalogs")
class MetaCatalogController {

    private final MetaCatalogService catalogService;
    private final MetaCatalogProductFromSupabaseService productFromSupabaseService;
    private final CurrentUserProvider currentUserProvider;

    @GetMapping
    @PreAuthorize("hasAnyRole('META_ADS_ADMIN','META_ADS_BUYER','META_ADS_VIEWER')")
    ResponseEntity<List<MetaCatalogResponse>> list(@PathVariable UUID accountId) {
        return ResponseEntity.ok(catalogService.listCatalogs(accountId, currentUserProvider.currentUser().userId()).stream()
                .map(MetaCatalogController::toResponse)
                .toList());
    }

    @PostMapping
    @PreAuthorize("hasAnyRole('META_ADS_ADMIN','META_ADS_BUYER')")
    ResponseEntity<MetaCatalogResponse> create(
            @PathVariable UUID accountId,
            @RequestBody MetaCatalogCreateRequest request
    ) {
        return ResponseEntity.ok(toResponse(catalogService.createCatalog(
                accountId,
                currentUserProvider.currentUser().userId(),
                request
        )));
    }

    @PatchMapping("/{catalogId}")
    @PreAuthorize("hasAnyRole('META_ADS_ADMIN','META_ADS_BUYER')")
    ResponseEntity<MetaCatalogResponse> update(
            @PathVariable UUID accountId,
            @PathVariable UUID catalogId,
            @RequestBody MetaCatalogUpdateRequest request
    ) {
        return ResponseEntity.ok(toResponse(catalogService.updateCatalog(
                accountId,
                currentUserProvider.currentUser().userId(),
                catalogId,
                request
        )));
    }

    @PostMapping("/{catalogId}/sync")
    @PreAuthorize("hasAnyRole('META_ADS_ADMIN','META_ADS_BUYER','META_ADS_VIEWER')")
    ResponseEntity<MetaCatalogResponse> sync(
            @PathVariable UUID accountId,
            @PathVariable UUID catalogId
    ) {
        return ResponseEntity.ok(toResponse(catalogService.syncCatalog(
                accountId,
                currentUserProvider.currentUser().userId(),
                catalogId
        )));
    }

    @DeleteMapping("/{catalogId}")
    @PreAuthorize("hasAnyRole('META_ADS_ADMIN','META_ADS_BUYER')")
    ResponseEntity<MetaCatalogResponse> delete(
            @PathVariable UUID accountId,
            @PathVariable UUID catalogId
    ) {
        return ResponseEntity.ok(toResponse(catalogService.deleteCatalog(
                accountId,
                currentUserProvider.currentUser().userId(),
                catalogId
        )));
    }

    @GetMapping("/{catalogId}/product-sets")
    @PreAuthorize("hasAnyRole('META_ADS_ADMIN','META_ADS_BUYER','META_ADS_VIEWER')")
    ResponseEntity<List<MetaProductSetResponse>> listProductSets(
            @PathVariable UUID accountId,
            @PathVariable UUID catalogId
    ) {
        return ResponseEntity.ok(catalogService.listProductSets(
                        accountId,
                        currentUserProvider.currentUser().userId(),
                        catalogId
                ).stream()
                .map(MetaCatalogController::toResponse)
                .toList());
    }

    @PostMapping("/{catalogId}/product-sets")
    @PreAuthorize("hasAnyRole('META_ADS_ADMIN','META_ADS_BUYER')")
    ResponseEntity<MetaProductSetResponse> createProductSet(
            @PathVariable UUID accountId,
            @PathVariable UUID catalogId,
            @RequestBody MetaProductSetCreateRequest request
    ) {
        return ResponseEntity.ok(toResponse(catalogService.createProductSet(
                accountId,
                currentUserProvider.currentUser().userId(),
                catalogId,
                request
        )));
    }

    @PatchMapping("/{catalogId}/product-sets/{productSetId}")
    @PreAuthorize("hasAnyRole('META_ADS_ADMIN','META_ADS_BUYER')")
    ResponseEntity<MetaProductSetResponse> updateProductSet(
            @PathVariable UUID accountId,
            @PathVariable UUID catalogId,
            @PathVariable UUID productSetId,
            @RequestBody MetaProductSetCreateRequest request
    ) {
        return ResponseEntity.ok(toResponse(catalogService.updateProductSet(
                accountId,
                currentUserProvider.currentUser().userId(),
                catalogId,
                productSetId,
                request
        )));
    }

    @PostMapping("/{catalogId}/product-sets/{productSetId}/sync")
    @PreAuthorize("hasAnyRole('META_ADS_ADMIN','META_ADS_BUYER','META_ADS_VIEWER')")
    ResponseEntity<MetaProductSetResponse> syncProductSet(
            @PathVariable UUID accountId,
            @PathVariable UUID catalogId,
            @PathVariable UUID productSetId
    ) {
        return ResponseEntity.ok(toResponse(catalogService.syncProductSet(
                accountId,
                currentUserProvider.currentUser().userId(),
                catalogId,
                productSetId
        )));
    }

    @DeleteMapping("/{catalogId}/product-sets/{productSetId}")
    @PreAuthorize("hasAnyRole('META_ADS_ADMIN','META_ADS_BUYER')")
    ResponseEntity<MetaProductSetResponse> deleteProductSet(
            @PathVariable UUID accountId,
            @PathVariable UUID catalogId,
            @PathVariable UUID productSetId
    ) {
        return ResponseEntity.ok(toResponse(catalogService.deleteProductSet(
                accountId,
                currentUserProvider.currentUser().userId(),
                catalogId,
                productSetId
        )));
    }

    @GetMapping("/{catalogId}/feeds")
    @PreAuthorize("hasAnyRole('META_ADS_ADMIN','META_ADS_BUYER','META_ADS_VIEWER')")
    ResponseEntity<List<MetaProductFeedResponse>> listFeeds(
            @PathVariable UUID accountId,
            @PathVariable UUID catalogId
    ) {
        return ResponseEntity.ok(catalogService.listProductFeeds(
                        accountId,
                        currentUserProvider.currentUser().userId(),
                        catalogId
                ).stream()
                .map(MetaCatalogController::toResponse)
                .toList());
    }

    @PostMapping("/{catalogId}/feeds")
    @PreAuthorize("hasAnyRole('META_ADS_ADMIN','META_ADS_BUYER')")
    ResponseEntity<MetaProductFeedResponse> createFeed(
            @PathVariable UUID accountId,
            @PathVariable UUID catalogId,
            @RequestBody MetaProductFeedCreateRequest request
    ) {
        return ResponseEntity.ok(toResponse(catalogService.createProductFeed(
                accountId,
                currentUserProvider.currentUser().userId(),
                catalogId,
                request
        )));
    }

    @PatchMapping("/{catalogId}/feeds/{feedId}")
    @PreAuthorize("hasAnyRole('META_ADS_ADMIN','META_ADS_BUYER')")
    ResponseEntity<MetaProductFeedResponse> updateFeed(
            @PathVariable UUID accountId,
            @PathVariable UUID catalogId,
            @PathVariable UUID feedId,
            @RequestBody MetaProductFeedCreateRequest request
    ) {
        return ResponseEntity.ok(toResponse(catalogService.updateProductFeed(
                accountId,
                currentUserProvider.currentUser().userId(),
                catalogId,
                feedId,
                request
        )));
    }

    @PostMapping("/{catalogId}/feeds/{feedId}/sync")
    @PreAuthorize("hasAnyRole('META_ADS_ADMIN','META_ADS_BUYER','META_ADS_VIEWER')")
    ResponseEntity<MetaProductFeedResponse> syncFeed(
            @PathVariable UUID accountId,
            @PathVariable UUID catalogId,
            @PathVariable UUID feedId
    ) {
        return ResponseEntity.ok(toResponse(catalogService.syncProductFeed(
                accountId,
                currentUserProvider.currentUser().userId(),
                catalogId,
                feedId
        )));
    }

    @DeleteMapping("/{catalogId}/feeds/{feedId}")
    @PreAuthorize("hasAnyRole('META_ADS_ADMIN','META_ADS_BUYER')")
    ResponseEntity<MetaProductFeedResponse> deleteFeed(
            @PathVariable UUID accountId,
            @PathVariable UUID catalogId,
            @PathVariable UUID feedId
    ) {
        return ResponseEntity.ok(toResponse(catalogService.deleteProductFeed(
                accountId,
                currentUserProvider.currentUser().userId(),
                catalogId,
                feedId
        )));
    }

    @GetMapping("/{catalogId}/feeds/{feedId}/uploads")
    @PreAuthorize("hasAnyRole('META_ADS_ADMIN','META_ADS_BUYER','META_ADS_VIEWER')")
    ResponseEntity<List<MetaProductFeedUploadResponse>> listFeedUploads(
            @PathVariable UUID accountId,
            @PathVariable UUID catalogId,
            @PathVariable UUID feedId
    ) {
        return ResponseEntity.ok(catalogService.listProductFeedUploads(
                        accountId,
                        currentUserProvider.currentUser().userId(),
                        catalogId,
                        feedId
                ).stream()
                .map(MetaCatalogController::toResponse)
                .toList());
    }

    @PostMapping("/{catalogId}/feeds/{feedId}/uploads/poll")
    @PreAuthorize("hasAnyRole('META_ADS_ADMIN','META_ADS_BUYER','META_ADS_VIEWER')")
    ResponseEntity<List<MetaProductFeedUploadResponse>> pollFeedUploads(
            @PathVariable UUID accountId,
            @PathVariable UUID catalogId,
            @PathVariable UUID feedId
    ) {
        return ResponseEntity.ok(catalogService.pollProductFeedUploads(
                        accountId,
                        currentUserProvider.currentUser().userId(),
                        catalogId,
                        feedId
                ).stream()
                .map(MetaCatalogController::toResponse)
                .toList());
    }

    @GetMapping("/{catalogId}/products")
    @PreAuthorize("hasAnyRole('META_ADS_ADMIN','META_ADS_BUYER','META_ADS_VIEWER')")
    ResponseEntity<List<MetaCatalogProductResponse>> listProducts(
            @PathVariable UUID accountId,
            @PathVariable UUID catalogId
    ) {
        return ResponseEntity.ok(catalogService.listProducts(
                        accountId,
                        currentUserProvider.currentUser().userId(),
                        catalogId
                ).stream()
                .map(MetaCatalogController::toResponse)
                .toList());
    }

    @PostMapping("/{catalogId}/products")
    @PreAuthorize("hasAnyRole('META_ADS_ADMIN','META_ADS_BUYER')")
    ResponseEntity<MetaCatalogProductResponse> createProduct(
            @PathVariable UUID accountId,
            @PathVariable UUID catalogId,
            @RequestBody MetaCatalogProductCreateRequest request
    ) {
        return ResponseEntity.ok(toResponse(catalogService.createProduct(
                accountId,
                currentUserProvider.currentUser().userId(),
                catalogId,
                request
        )));
    }

    @PostMapping("/{catalogId}/products/from-supabase/{productId}")
    @PreAuthorize("hasAnyRole('META_ADS_ADMIN','META_ADS_BUYER')")
    ResponseEntity<MetaCatalogProductResponse> createProductFromSupabase(
            @PathVariable UUID accountId,
            @PathVariable UUID catalogId,
            @PathVariable String productId
    ) {
        return ResponseEntity.ok(toResponse(productFromSupabaseService.createProduct(
                accountId,
                currentUserProvider.currentUser().userId(),
                catalogId,
                productId
        )));
    }

    @GetMapping("/{catalogId}/products/batches")
    @PreAuthorize("hasAnyRole('META_ADS_ADMIN','META_ADS_BUYER','META_ADS_VIEWER')")
    ResponseEntity<List<MetaCatalogProductBatchResponse>> listProductBatches(
            @PathVariable UUID accountId,
            @PathVariable UUID catalogId
    ) {
        return ResponseEntity.ok(catalogService.listProductBatches(
                        accountId,
                        currentUserProvider.currentUser().userId(),
                        catalogId
                ).stream()
                .map(MetaCatalogController::toResponse)
                .toList());
    }

    @PostMapping("/{catalogId}/products/batch")
    @PreAuthorize("hasAnyRole('META_ADS_ADMIN','META_ADS_BUYER')")
    ResponseEntity<MetaCatalogProductBatchResponse> mutateProductsBatch(
            @PathVariable UUID accountId,
            @PathVariable UUID catalogId,
            @RequestBody MetaCatalogProductBatchRequest request
    ) {
        return ResponseEntity.ok(toResponse(catalogService.mutateProductsBatch(
                accountId,
                currentUserProvider.currentUser().userId(),
                catalogId,
                request
        )));
    }

    @PatchMapping("/{catalogId}/products/{productId}")
    @PreAuthorize("hasAnyRole('META_ADS_ADMIN','META_ADS_BUYER')")
    ResponseEntity<MetaCatalogProductResponse> updateProduct(
            @PathVariable UUID accountId,
            @PathVariable UUID catalogId,
            @PathVariable UUID productId,
            @RequestBody MetaCatalogProductCreateRequest request
    ) {
        return ResponseEntity.ok(toResponse(catalogService.updateProduct(
                accountId,
                currentUserProvider.currentUser().userId(),
                catalogId,
                productId,
                request
        )));
    }

    @PostMapping("/{catalogId}/products/{productId}/sync")
    @PreAuthorize("hasAnyRole('META_ADS_ADMIN','META_ADS_BUYER','META_ADS_VIEWER')")
    ResponseEntity<MetaCatalogProductResponse> syncProduct(
            @PathVariable UUID accountId,
            @PathVariable UUID catalogId,
            @PathVariable UUID productId
    ) {
        return ResponseEntity.ok(toResponse(catalogService.syncProduct(
                accountId,
                currentUserProvider.currentUser().userId(),
                catalogId,
                productId
        )));
    }

    @DeleteMapping("/{catalogId}/products/{productId}")
    @PreAuthorize("hasAnyRole('META_ADS_ADMIN','META_ADS_BUYER')")
    ResponseEntity<MetaCatalogProductResponse> deleteProduct(
            @PathVariable UUID accountId,
            @PathVariable UUID catalogId,
            @PathVariable UUID productId
    ) {
        return ResponseEntity.ok(toResponse(catalogService.deleteProduct(
                accountId,
                currentUserProvider.currentUser().userId(),
                catalogId,
                productId
        )));
    }

    private static MetaCatalogResponse toResponse(MetaCatalogEntity catalog) {
        return new MetaCatalogResponse(
                catalog.getId(),
                catalog.getMetaAccountId(),
                catalog.getBusinessId(),
                catalog.getMetaCatalogId(),
                catalog.getName(),
                catalog.getVertical(),
                catalog.getStatus().name(),
                catalog.getLastError(),
                catalog.getLastSyncedAt(),
                catalog.getDeletedAt(),
                catalog.getCreatedAt(),
                catalog.getUpdatedAt()
        );
    }

    private static MetaProductSetResponse toResponse(MetaProductSetEntity productSet) {
        return new MetaProductSetResponse(
                productSet.getId(),
                productSet.getMetaAccountId(),
                productSet.getCatalogId(),
                productSet.getMetaCatalogId(),
                productSet.getMetaProductSetId(),
                productSet.getName(),
                productSet.getFilterJson(),
                productSet.getStatus().name(),
                productSet.getLastError(),
                productSet.getLastSyncedAt(),
                productSet.getDeletedAt(),
                productSet.getCreatedAt(),
                productSet.getUpdatedAt()
        );
    }

    private static MetaProductFeedResponse toResponse(MetaProductFeedEntity feed) {
        return new MetaProductFeedResponse(
                feed.getId(),
                feed.getMetaAccountId(),
                feed.getCatalogId(),
                feed.getMetaCatalogId(),
                feed.getMetaProductFeedId(),
                feed.getName(),
                feed.getFeedUrl(),
                feed.getScheduleJson(),
                feed.getStatus().name(),
                feed.getLastError(),
                feed.getLastSyncedAt(),
                feed.getDeletedAt(),
                feed.getCreatedAt(),
                feed.getUpdatedAt()
        );
    }

    private static MetaCatalogProductResponse toResponse(MetaCatalogProductEntity product) {
        return new MetaCatalogProductResponse(
                product.getId(),
                product.getMetaAccountId(),
                product.getCatalogId(),
                product.getMetaCatalogId(),
                product.getMetaProductItemId(),
                product.getRetailerId(),
                product.getName(),
                product.getAvailability(),
                product.getCondition(),
                product.getPrice(),
                product.getCurrency(),
                product.getUrl(),
                product.getImageUrl(),
                product.getBrand(),
                product.getStatus().name(),
                product.getLastError(),
                product.getLastSyncedAt(),
                product.getDeletedAt(),
                product.getCreatedAt(),
                product.getUpdatedAt()
        );
    }

    private static MetaProductFeedUploadResponse toResponse(MetaProductFeedUploadEntity upload) {
        return new MetaProductFeedUploadResponse(
                upload.getId(),
                upload.getMetaAccountId(),
                upload.getCatalogId(),
                upload.getProductFeedId(),
                upload.getMetaCatalogId(),
                upload.getMetaProductFeedId(),
                upload.getMetaUploadId(),
                upload.getUploadStatus(),
                upload.getRowsReceived(),
                upload.getRowsProcessed(),
                upload.getRowsInvalid(),
                upload.getItemsInserted(),
                upload.getItemsUpdated(),
                upload.getItemsDeleted(),
                upload.getStartedAtText(),
                upload.getEndedAtText(),
                upload.getStatus().name(),
                upload.getLastError(),
                upload.getLastPolledAt(),
                upload.getCreatedAt(),
                upload.getUpdatedAt()
        );
    }

    private static MetaCatalogProductBatchResponse toResponse(MetaCatalogProductBatchEntity batch) {
        return new MetaCatalogProductBatchResponse(
                batch.getId(),
                batch.getMetaAccountId(),
                batch.getCatalogId(),
                batch.getMetaCatalogId(),
                batch.getRequestCount(),
                batch.getStatus().name(),
                batch.getLastError(),
                batch.getCreatedAt(),
                batch.getUpdatedAt()
        );
    }
}
