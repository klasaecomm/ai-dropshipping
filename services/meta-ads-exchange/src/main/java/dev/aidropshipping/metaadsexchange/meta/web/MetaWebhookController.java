package dev.aidropshipping.metaadsexchange.meta.web;

import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import dev.aidropshipping.metaadsexchange.meta.application.MetaWebhookService;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaOperationStatus;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaWebhookEventEntity;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaWebhookSubscriptionEntity;
import dev.aidropshipping.metaadsexchange.security.CurrentUserProvider;
import dev.aidropshipping.metaadsexchange.web.dto.MetaWebhookSubscriptionRequest;
import dev.aidropshipping.metaadsexchange.web.dto.MetaWebhookSubscriptionResponse;

import java.util.List;
import java.util.Map;

@RestController
@RequiredArgsConstructor
@RequestMapping("/api/meta/webhooks")
class MetaWebhookController {

    private static final String SIGNATURE_HEADER = "X-Hub-Signature-256";

    private final MetaWebhookService webhookService;
    private final CurrentUserProvider currentUserProvider;

    @GetMapping
    ResponseEntity<String> verify(
            @RequestParam("hub.mode") String mode,
            @RequestParam("hub.verify_token") String verifyToken,
            @RequestParam("hub.challenge") String challenge
    ) {
        return ResponseEntity.ok(webhookService.verify(mode, verifyToken, challenge));
    }

    @PostMapping
    ResponseEntity<Map<String, Object>> receive(
            @RequestBody String payload,
            @RequestHeader(value = SIGNATURE_HEADER, required = false) String signature
    ) {
        MetaWebhookEventEntity event = webhookService.receive(payload, signature);
        HttpStatus status = event.getVerificationStatus() == MetaOperationStatus.INVALID
                ? HttpStatus.UNAUTHORIZED
                : HttpStatus.OK;
        return ResponseEntity.status(status)
                .header(HttpHeaders.CACHE_CONTROL, "no-store")
                .body(Map.of(
                        "id", event.getId(),
                        "status", event.getVerificationStatus().name()
                ));
    }

    @GetMapping("/subscriptions")
    @PreAuthorize("hasRole('META_ADS_ADMIN')")
    ResponseEntity<List<MetaWebhookSubscriptionResponse>> listSubscriptions() {
        return ResponseEntity.ok(webhookService.listSubscriptions(currentUserProvider.currentUser().userId()).stream()
                .map(MetaWebhookController::toResponse)
                .toList());
    }

    @PostMapping("/subscriptions")
    @PreAuthorize("hasRole('META_ADS_ADMIN')")
    ResponseEntity<MetaWebhookSubscriptionResponse> subscribe(
            @RequestBody MetaWebhookSubscriptionRequest request
    ) {
        return ResponseEntity.ok(toResponse(webhookService.subscribe(
                currentUserProvider.currentUser().userId(),
                request
        )));
    }

    private static MetaWebhookSubscriptionResponse toResponse(MetaWebhookSubscriptionEntity subscription) {
        return new MetaWebhookSubscriptionResponse(
                subscription.getId(),
                subscription.getObjectType(),
                subscription.getCallbackUrl(),
                subscription.getFieldsCsv(),
                subscription.isIncludeValues(),
                subscription.getStatus().name(),
                subscription.getLastError(),
                subscription.getCreatedAt(),
                subscription.getUpdatedAt()
        );
    }
}
