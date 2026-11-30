package dev.aidropshipping.metaadsexchange.meta.web;

import lombok.RequiredArgsConstructor;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import dev.aidropshipping.metaadsexchange.meta.application.MetaConversionsApiService;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaConversionsEventEntity;
import dev.aidropshipping.metaadsexchange.security.CurrentUserProvider;
import dev.aidropshipping.metaadsexchange.web.dto.MetaConversionBatchRequest;
import dev.aidropshipping.metaadsexchange.web.dto.MetaConversionDeduplicationReportResponse;
import dev.aidropshipping.metaadsexchange.web.dto.MetaConversionEventRequest;
import dev.aidropshipping.metaadsexchange.web.dto.MetaConversionEventResponse;

import java.time.Instant;
import java.util.List;
import java.util.UUID;

@RestController
@RequiredArgsConstructor
@RequestMapping("/api/meta/accounts/{accountId}/conversions")
class MetaConversionsController {

    private final MetaConversionsApiService conversionsApiService;
    private final CurrentUserProvider currentUserProvider;

    @PostMapping("/events")
    @PreAuthorize("hasAnyRole('META_ADS_ADMIN','META_ADS_BUYER','META_ADS_SYSTEM')")
    ResponseEntity<MetaConversionEventResponse> sendEvent(
            @PathVariable UUID accountId,
            @RequestBody MetaConversionEventRequest request
    ) {
        return ResponseEntity.ok(toResponse(conversionsApiService.send(
                accountId,
                currentUserProvider.currentUser().userId(),
                request
        )));
    }

    @PostMapping("/events/batch")
    @PreAuthorize("hasAnyRole('META_ADS_ADMIN','META_ADS_BUYER','META_ADS_SYSTEM')")
    ResponseEntity<List<MetaConversionEventResponse>> sendBatch(
            @PathVariable UUID accountId,
            @RequestBody MetaConversionBatchRequest request
    ) {
        return ResponseEntity.ok(conversionsApiService.sendBatch(
                        accountId,
                        currentUserProvider.currentUser().userId(),
                        request
                ).stream()
                .map(MetaConversionsController::toResponse)
                .toList());
    }

    @PostMapping("/offline-events")
    @PreAuthorize("hasAnyRole('META_ADS_ADMIN','META_ADS_BUYER','META_ADS_SYSTEM')")
    ResponseEntity<MetaConversionEventResponse> sendOfflineEvent(
            @PathVariable UUID accountId,
            @RequestBody MetaConversionEventRequest request
    ) {
        return ResponseEntity.ok(toResponse(conversionsApiService.sendOffline(
                accountId,
                currentUserProvider.currentUser().userId(),
                request
        )));
    }

    @PostMapping("/offline-events/batch")
    @PreAuthorize("hasAnyRole('META_ADS_ADMIN','META_ADS_BUYER','META_ADS_SYSTEM')")
    ResponseEntity<List<MetaConversionEventResponse>> sendOfflineBatch(
            @PathVariable UUID accountId,
            @RequestBody MetaConversionBatchRequest request
    ) {
        return ResponseEntity.ok(conversionsApiService.sendOfflineBatch(
                        accountId,
                        currentUserProvider.currentUser().userId(),
                        request
                ).stream()
                .map(MetaConversionsController::toResponse)
                .toList());
    }

    @GetMapping("/deduplication")
    @PreAuthorize("hasAnyRole('META_ADS_ADMIN','META_ADS_BUYER','META_ADS_VIEWER','META_ADS_SYSTEM')")
    ResponseEntity<MetaConversionDeduplicationReportResponse> deduplicationReport(
            @PathVariable UUID accountId,
            @RequestParam(required = false) Instant from,
            @RequestParam(required = false) Instant to
    ) {
        return ResponseEntity.ok(conversionsApiService.deduplicationReport(
                accountId,
                currentUserProvider.currentUser().userId(),
                from,
                to
        ));
    }

    private static MetaConversionEventResponse toResponse(MetaConversionsEventEntity event) {
        return new MetaConversionEventResponse(
                event.getId(),
                event.getMetaAccountId(),
                event.getPixelId(),
                event.getEventSourceType().name(),
                event.getEventSourceChannel().name(),
                event.getEventName(),
                event.getEventId(),
                event.getStatus().name(),
                event.getResponsePayload(),
                event.getLastError(),
                event.getRetryAttempts(),
                event.getNextRetryAt(),
                event.getLastRetryAt(),
                event.getRetryMessage(),
                event.getCreatedAt(),
                event.getUpdatedAt()
        );
    }
}
