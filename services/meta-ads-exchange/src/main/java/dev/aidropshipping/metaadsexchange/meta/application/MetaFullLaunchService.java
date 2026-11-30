package dev.aidropshipping.metaadsexchange.meta.application;

import com.facebook.ads.sdk.APIException;
import com.facebook.ads.sdk.Ad;
import com.facebook.ads.sdk.AdCreative;
import com.facebook.ads.sdk.AdSet;
import com.facebook.ads.sdk.Campaign;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import io.micrometer.core.instrument.MeterRegistry;
import io.micrometer.core.instrument.Timer;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.data.domain.PageRequest;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import dev.aidropshipping.metaadsexchange.automation.domain.CampaignPreset;
import dev.aidropshipping.metaadsexchange.config.meta.MetaBusinessSdkProperties;
import dev.aidropshipping.metaadsexchange.meta.domain.MetaCampaignType;
import dev.aidropshipping.metaadsexchange.meta.domain.MetaCreativeFormat;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAccountEntity;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAssetEntity;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAssetRepository;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaCreativeEntity;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaCreativeRepository;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaFullLaunchRequestEntity;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaFullLaunchRequestRepository;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaLaunchCompensationStatus;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaLaunchStep;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaRequestStatus;
import dev.aidropshipping.metaadsexchange.outbox.application.TransactionalOutboxService;
import dev.aidropshipping.metaadsexchange.web.dto.MetaFullLaunchAdRequest;
import dev.aidropshipping.metaadsexchange.web.dto.MetaFullLaunchAdSetRequest;
import dev.aidropshipping.metaadsexchange.web.dto.MetaFullLaunchCreativeRequest;
import dev.aidropshipping.metaadsexchange.web.dto.MetaFullLaunchRequest;
import dev.aidropshipping.metaadsexchange.web.dto.MetaFullLaunchValidationResponse;

import java.util.HashMap;
import java.util.HashSet;
import java.util.ArrayList;
import java.util.Collection;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Duration;
import java.time.Instant;
import java.util.HexFormat;

@Service
@RequiredArgsConstructor
@Slf4j
public class MetaFullLaunchService {

    public static final String FULL_LAUNCH_EVENT_TYPE = "MetaFullLaunchRequested";
    private static final Duration PROCESSING_TIMEOUT = Duration.ofMinutes(15);
    private static final int IDEMPOTENCY_KEY_MAX_LENGTH = 255;

    private final MetaAccountService accountService;
    private final MetaAssetRepository assetRepository;
    private final MetaAssetUploadService assetUploadService;
    private final MetaCreativeRepository creativeRepository;
    private final MetaFullLaunchRequestRepository launchRequestRepository;
    private final MetaApiContextFactory contextFactory;
    private final MetaCreativeService creativeService;
    private final MetaAccountCampaignManagementService campaignManagementService;
    private final MetaCampaignCacheService campaignCacheService;
    private final TransactionalOutboxService outboxService;
    private final MetaBusinessSdkProperties metaProperties;
    private final ObjectMapper objectMapper;
    private final MeterRegistry meterRegistry;
    private final MetaApiRateLimiter rateLimiter;
    private final MetaLibraryLaunchBridge libraryBridge;
    private final MetaFullLaunchJournal journal;
    private final MetaLaunchTransactions transactions;
    private final MetaFullLaunchStatusService statuses;
    private final MetaPagePromotionService pagePromotion;

    @Value("${app.meta.full-launch-retry.initial-delay:PT1M}")
    private Duration fullLaunchRetryInitialDelay = Duration.ofMinutes(1);

    @Value("${app.meta.full-launch-retry.max-delay:PT15M}")
    private Duration fullLaunchRetryMaxDelay = Duration.ofMinutes(15);

    @Value("${app.meta.full-launch-retry.max-attempts:3}")
    private int fullLaunchRetryMaxAttempts = 3;

    @Value("${app.meta.full-launch-ad-create.media-readiness-retry-delay:PT3S}")
    private Duration adCreateMediaReadinessRetryDelay = Duration.ofSeconds(3);

    @Value("${app.meta.full-launch-ad-create.media-readiness-max-attempts:3}")
    private int adCreateMediaReadinessMaxAttempts = 3;

    @Transactional(readOnly = true)
    public MetaFullLaunchValidationResponse validate(
            UUID accountId,
            String ownerUserId,
            MetaFullLaunchRequest request
    ) {
        if (request == null) {
            return new MetaFullLaunchValidationResponse(false, "request is required", List.of());
        }
        try {
            MetaAccountEntity account = accountService.getForRemoteCall(accountId, ownerUserId);
            validateBeforeRemoteCalls(account, effectivePreset(request), request);
            pagePromotion.requireEligible(account, request.pageId());
            return new MetaFullLaunchValidationResponse(true, "Launch request passed local checks and current account/Page promotion verification", validationWarnings(request));
        } catch (IllegalArgumentException | IllegalStateException exception) {
            return new MetaFullLaunchValidationResponse(false, exception.getMessage(), List.of());
        }
    }

    @Transactional(propagation = org.springframework.transaction.annotation.Propagation.NOT_SUPPORTED)
    public MetaFullLaunchRequestEntity launch(UUID accountId, String ownerUserId, MetaFullLaunchRequest request) {
        // Accept and commit the identity before the first external write, also for the synchronous endpoint.
        var accepted = transactions.commit(() -> {
            if (request == null) throw new IllegalArgumentException("request is required");
            var normalized = normalizeLaunchRequest(request);
            MetaAccountEntity account = accountService.get(accountId, ownerUserId);
            transactions.serializeRequest(ownerUserId, account.getId(), normalized.idempotencyKey());
            rejectCancelledIdentity(account,ownerUserId,normalized.idempotencyKey());
            var existing = findExistingIdempotentRequest(account, ownerUserId, normalized);
            if (existing != null) return new Accepted(existing, false);
            if (!metaProperties.writeEnabled()) throw new IllegalStateException("Meta write operations are disabled");
            account = accountService.getForRemoteCall(accountId, ownerUserId);
            var execution = MetaLibraryLaunchBridge.usesLibrary(normalized) ? libraryBridge.snapshot(normalized) : normalized;
            var created = createLaunchRequest(account, ownerUserId, execution, normalized);
            outboxService.enqueue("MetaFullLaunchRequest", created.getId().toString(), ownerUserId, FULL_LAUNCH_EVENT_TYPE,
                    toJson(new MetaFullLaunchRequestedPayload(created.getId(), ownerUserId, account.getId())));
            return new Accepted(created, true);
        });
        if (!accepted.created()) return accepted.entity();
        return transactions.commit(() -> executeAccepted(accepted.entity().getId()));
    }
    private record Accepted(MetaFullLaunchRequestEntity entity, boolean created) {}

    @Transactional
    public MetaFullLaunchRequestEntity requestAsync(UUID accountId, String ownerUserId, MetaFullLaunchRequest request) {
        if (request == null) {
            throw new IllegalArgumentException("request is required");
        }
        request = normalizeLaunchRequest(request);
        MetaAccountEntity account = accountService.get(accountId, ownerUserId);
        transactions.serializeRequest(ownerUserId, account.getId(), request.idempotencyKey());
        rejectCancelledIdentity(account,ownerUserId,request.idempotencyKey());
        MetaFullLaunchRequestEntity existing = findExistingIdempotentRequest(account, ownerUserId, request);
        if (existing != null) {
            return existing;
        }
        if (!metaProperties.writeEnabled()) throw new IllegalStateException("Meta write operations are disabled");
        account = accountService.getForRemoteCall(accountId, ownerUserId);
        var execution = MetaLibraryLaunchBridge.usesLibrary(request) ? libraryBridge.snapshot(request) : request;
        validateBeforeRemoteCalls(account, effectivePreset(execution), execution);
        pagePromotion.requireEligible(account, execution.pageId());
        MetaFullLaunchRequestEntity launchRequest = createLaunchRequest(account, ownerUserId, execution, request);
        outboxService.enqueue(
                "MetaFullLaunchRequest",
                launchRequest.getId().toString(),
                ownerUserId,
                FULL_LAUNCH_EVENT_TYPE,
                toJson(new MetaFullLaunchRequestedPayload(launchRequest.getId(), ownerUserId, accountId))
        );
        return launchRequest;
    }

    private void rejectCancelledIdentity(MetaAccountEntity account,String owner,String key) {
        if(key!=null&&launchRequestRepository.findByOwnerUserIdAndMetaAccountIdAndIdempotencyKey(owner,account.getId(),key)
                .filter(MetaFullLaunchRequestEntity::isCancelledBeforeDispatch).isPresent())
            throw new IllegalStateException("Ta próba została anulowana. Nowa kampania wymaga nowej tożsamości próby.");
    }

    @Transactional
    public MetaFullLaunchRequestEntity cancelUnaccepted(UUID accountId,String owner,MetaFullLaunchRequest input) {
        if(input==null)throw new IllegalArgumentException("request is required");
        var request=normalizeLaunchRequest(input);
        if(request.idempotencyKey()==null)throw new IllegalArgumentException("idempotencyKey is required");
        var account=accountService.get(accountId,owner);
        transactions.serializeRequest(owner,account.getId(),request.idempotencyKey());
        var existing=launchRequestRepository.findByOwnerUserIdAndMetaAccountIdAndIdempotencyKey(owner,account.getId(),request.idempotencyKey());
        if(existing.isPresent()) {
            if(existing.get().isCancelledBeforeDispatch())return existing.get();
            throw new IllegalStateException("Zlecenie zostało już przyjęte. Sprawdź jego postęp zamiast anulować nieprzyjętą próbę.");
        }
        var cancelled=createLaunchRequest(account,owner,request,request);
        cancelled.cancelBeforeDispatch();
        return launchRequestRepository.save(cancelled);
    }

    @Transactional(readOnly = true)
    public MetaFullLaunchRequestEntity getRequest(UUID accountId, String ownerUserId, UUID requestId) {
        MetaFullLaunchRequestEntity launchRequest = launchRequestRepository.findById(requestId)
                .orElseThrow(() -> new MetaResourceNotFoundException("Meta full launch request not found: " + requestId));
        if (!ownerUserId.equals(launchRequest.getOwnerUserId()) || !accountId.equals(launchRequest.getMetaAccountId())) {
            throw new MetaResourceNotFoundException("Meta full launch request not found: " + requestId);
        }
        return launchRequest;
    }

    @Transactional
    public MetaFullLaunchRequestEntity retryAsync(UUID accountId, UUID requestId, String ownerUserId) {
        MetaFullLaunchRequestEntity launchRequest = launchRequestRepository.findByIdForExecution(requestId)
                .orElseThrow(() -> new MetaResourceNotFoundException("Meta full launch request not found: " + requestId));
        if (!ownerUserId.equals(launchRequest.getOwnerUserId()) || !accountId.equals(launchRequest.getMetaAccountId())) {
            throw new MetaResourceNotFoundException("Meta full launch request not found: " + requestId);
        }
        if(launchRequest.isCancelledBeforeDispatch())throw new IllegalStateException("Anulowanej próby nie można wysłać ponownie.");
        if(launchRequest.isClosedAfterReview())throw new IllegalStateException("Zamkniętej próby nie można wysłać ponownie.");
        if(launchRequest.getStatus()==MetaRequestStatus.PENDING&&!isProcessingTimedOut(launchRequest))
            throw new IllegalStateException("Zlecenie oczekuje już na wykonanie.");
        if (launchRequest.getStatus() == MetaRequestStatus.COMPLETED) {
            throw new IllegalStateException("Only failed or pending full launch requests can be retried");
        }
        if (launchRequest.getStatus() == MetaRequestStatus.PROCESSING && !isProcessingTimedOut(launchRequest)) {
            throw new IllegalStateException("Full launch request is still processing");
        }
        requireCompensatedBeforeRetry(launchRequest);
        if (journal.hasUnknown(launchRequest)) throw new IllegalStateException("Nieznany wynik operacji Meta wymaga sprawdzenia przed ponowieniem.");
        enqueueFullLaunchRetry(launchRequest);
        return launchRequest;
    }

    @Transactional
    public int enqueueDueRetries(int maxAttempts, int batchSize) {
        Instant now = Instant.now();
        List<MetaFullLaunchRequestEntity> dueRequests = launchRequestRepository.findDueRetries(
                now,
                maxAttempts,
                PageRequest.of(0, Math.max(1, batchSize))
        );
        int enqueued = 0;
        for (MetaFullLaunchRequestEntity launchRequest : dueRequests) {
            if (launchRequest.isClosedAfterReview() || requiresCompensationBeforeRetry(launchRequest) || journal.hasUnknown(launchRequest)) {
                continue;
            }
            enqueueFullLaunchRetry(launchRequest);
            enqueued++;
        }
        return enqueued;
    }

    @Transactional
    public MetaFullLaunchRequestEntity executeAccepted(UUID requestId) {
        MetaFullLaunchRequestEntity launchRequest = launchRequestRepository.findByIdForExecution(requestId)
                .orElseThrow(() -> new MetaResourceNotFoundException("Meta full launch request not found: " + requestId));
        if (launchRequest.isCancelledBeforeDispatch() || launchRequest.getStatus() == MetaRequestStatus.COMPLETED
                || launchRequest.getStatus() == MetaRequestStatus.FAILED) {
            return launchRequest;
        }
        if (launchRequest.getStatus() == MetaRequestStatus.PROCESSING && !isProcessingTimedOut(launchRequest)) {
            return launchRequest;
        }
        if (requiresCompensationBeforeRetry(launchRequest)) {
            return launchRequest;
        }
        MetaFullLaunchRequest request = fromJson(launchRequest.getPayloadJson(), MetaFullLaunchRequest.class);
        MetaAccountEntity account = accountService.getForLaunchExecution(launchRequest.getMetaAccountId(), launchRequest.getOwnerUserId());
        executeLaunch(account, launchRequest.getOwnerUserId(), launchRequest, request);
        return launchRequestRepository.save(launchRequest);
    }

    private MetaFullLaunchRequestEntity createLaunchRequest(
            MetaAccountEntity account,
            String ownerUserId,
            MetaFullLaunchRequest request,
            MetaFullLaunchRequest clientInput
    ) {
        return launchRequestRepository.save(MetaFullLaunchRequestEntity.create(
                MetaFullLaunchRequestEntity.MetaFullLaunchCreation.builder()
                        .ownerUserId(ownerUserId)
                        .metaAccountId(account.getId())
                        .executionMetaAccountId(account.getMetaAccountId())
                        .executionConfigurationJson(MetaLaunchConfiguration.describe(account))
                        .executionCredentialFingerprint(MetaLaunchConfiguration.credentialFingerprint(account))
                        .campaignName(requireText(request.name(), "name"))
                        .productId(request.productId())
                        .brandId(request.brandId())
                        .idempotencyKey(normalizeIdempotencyKey(request.idempotencyKey()))
                        .campaignType(request.campaignType() != null ? request.campaignType() : MetaCampaignType.TEST)
                        .preset(effectivePreset(request))
                        .payloadJson(toJson(request))
                        .acceptedInputJson(toJson(clientInput))
                        .build()
        ));
    }

    private MetaFullLaunchRequestEntity findExistingIdempotentRequest(
            MetaAccountEntity account,
            String ownerUserId,
            MetaFullLaunchRequest request
    ) {
        String idempotencyKey = normalizeIdempotencyKey(request.idempotencyKey());
        if (!hasText(idempotencyKey)) {
            return null;
        }
        MetaFullLaunchRequestEntity existing = launchRequestRepository
                .findByOwnerUserIdAndMetaAccountIdAndIdempotencyKey(ownerUserId, account.getId(), idempotencyKey)
                .orElse(null);
        if (existing == null) {
            return null;
        }
        if (!matchesAcceptedInput(existing, request)) {
            throw new IllegalArgumentException("idempotencyKey is already used by another full launch payload");
        }
        return existing;
    }

    private boolean matchesAcceptedInput(MetaFullLaunchRequestEntity existing, MetaFullLaunchRequest input) {
        if (existing.getAcceptedInputJson() != null) {
            var accepted = fromJson(existing.getAcceptedInputJson(), JsonNode.class);
            return accepted != null && accepted.isObject() && accepted.equals(fromJson(toJson(input), JsonNode.class));
        }
        // Legacy rows only retain the execution snapshot. An omitted checksum selects the
        // already-pinned version; an explicit checksum must agree. Never re-describe the source.
        var saved = fromJson(existing.getPayloadJson(), MetaFullLaunchRequest.class);
        if (MetaLibraryLaunchBridge.usesLibrary(input) && MetaLibraryLaunchBridge.usesLibrary(saved)) {
            var pinned = new java.util.LinkedHashMap<>(input.libraryAssets());
            for (var entry : input.libraryAssets().entrySet()) {
                var selected = entry.getValue();
                var recorded = saved.libraryAssets().get(entry.getKey());
                if (selected == null || recorded == null) return false;
                if (selected.checksum() == null) {
                    if (!java.util.Objects.equals(selected.renderUrl(), recorded.renderUrl())
                            || recorded.checksum() == null || !recorded.checksum().matches("[a-f0-9]{64}")) return false;
                    pinned.put(entry.getKey(), recorded);
                }
            }
            input = input.withLibraryAssets(pinned);
        }
        return objectMapper.valueToTree(saved).equals(objectMapper.valueToTree(input));
    }

    private static String normalizeIdempotencyKey(String idempotencyKey) {
        if (!hasText(idempotencyKey)) {
            return null;
        }
        String normalized = idempotencyKey.trim();
        if (normalized.length() <= IDEMPOTENCY_KEY_MAX_LENGTH) {
            return normalized;
        }
        return "sha256:" + sha256Hex(normalized);
    }

    private static String sha256Hex(String value) {
        try {
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            return HexFormat.of().formatHex(digest.digest(value.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException exception) {
            throw new IllegalStateException("SHA-256 digest is not available", exception);
        }
    }

    private static MetaFullLaunchRequest normalizeLaunchRequest(MetaFullLaunchRequest request) {
        String idempotencyKey = normalizeIdempotencyKey(request.idempotencyKey());
        if ((idempotencyKey == null && request.idempotencyKey() == null)
                || (idempotencyKey != null && idempotencyKey.equals(request.idempotencyKey()))) {
            return request;
        }
        return new MetaFullLaunchRequest(
                request.name(),
                request.brandId(),
                request.productId(),
                request.campaignType(),
                request.preset(),
                request.adSets(),
                request.creatives(),
                request.ads(),
                request.publish(),
                request.productCatalogId(),
                request.productSetId(),
                idempotencyKey,
                request.libraryAssets(),
                request.pageId()
        );
    }

    private static int size(Collection<?> values) {
        return values != null ? values.size() : 0;
    }

    private static List<UUID> assetIds(Collection<List<MetaAssetEntity>> assetGroups) {
        if (assetGroups == null) {
            return List.of();
        }
        return assetGroups.stream()
                .flatMap(Collection::stream)
                .map(MetaAssetEntity::getId)
                .toList();
    }

    private static String metaCreativeId(AdCreative created) {
        if (created == null) {
            return null;
        }
        if (hasText(created.getFieldId())) {
            return created.getFieldId();
        }
        return created.getId();
    }

    private static String objectStorySpecSummary(String value) {
        if (!hasText(value)) {
            return "missing";
        }
        return "present(length=%d,hash=%s,pageId=%s,linkData=%s,templateData=%s,videoData=%s)"
                .formatted(
                        value.length(),
                        Integer.toHexString(value.hashCode()),
                        value.contains("\"page_id\""),
                        value.contains("\"link_data\""),
                        value.contains("\"template_data\""),
                        value.contains("\"video_data\"")
                );
    }

    private static String exceptionForLog(Exception exception) {
        if (exception instanceof APIException apiException && hasText(apiException.getRawResponse())) {
            return truncate(apiException.getRawResponse(), 2000);
        }
        return truncate(exception.getMessage(), 2000);
    }

    private static boolean isCarouselChildMediaReadinessError(APIException exception) {
        String rawResponse = exception.getRawResponse();
        return rawResponse != null && rawResponse.contains("\"error_subcode\":1443225");
    }

    private static void sleepBeforeRetry(Duration retryDelay) {
        if (retryDelay == null || retryDelay.isZero() || retryDelay.isNegative()) {
            return;
        }
        try {
            Thread.sleep(retryDelay.toMillis());
        } catch (InterruptedException exception) {
            Thread.currentThread().interrupt();
            throw new IllegalStateException("Interrupted while waiting for Meta ad create retry", exception);
        }
    }

    private static String truncate(String value, int maxLength) {
        if (value == null || value.length() <= maxLength) {
            return value;
        }
        return value.substring(0, maxLength);
    }

    private static boolean isProcessingTimedOut(MetaFullLaunchRequestEntity launchRequest) {
        Instant updatedAt = launchRequest.getUpdatedAt();
        return updatedAt != null && updatedAt.plus(PROCESSING_TIMEOUT).isBefore(Instant.now());
    }

    private static void requireCompensatedBeforeRetry(MetaFullLaunchRequestEntity launchRequest) {
        if (requiresCompensationBeforeRetry(launchRequest)) {
            throw new IllegalStateException("Full launch retry requires successful compensation of already-created Meta objects");
        }
    }

    private static boolean requiresCompensationBeforeRetry(MetaFullLaunchRequestEntity launchRequest) {
        return launchRequest.getStatus() == MetaRequestStatus.FAILED
                && hasCreatedMetaObjects(launchRequest)
                && launchRequest.getCompensationStatus() != MetaLaunchCompensationStatus.COMPLETED;
    }

    private static boolean hasCreatedMetaObjects(MetaFullLaunchRequestEntity launchRequest) {
        return hasText(launchRequest.getMetaCampaignId())
                || hasText(launchRequest.getMetaAdSetIdsJson())
                || hasText(launchRequest.getMetaCreativeIdsJson())
                || hasText(launchRequest.getMetaAdIdsJson());
    }

    private void enqueueFullLaunchRetry(MetaFullLaunchRequestEntity launchRequest) {
        outboxService.enqueue(
                "MetaFullLaunchRequest",
                launchRequest.getId().toString(),
                launchRequest.getOwnerUserId(),
                FULL_LAUNCH_EVENT_TYPE,
                toJson(new MetaFullLaunchRequestedPayload(
                        launchRequest.getId(),
                        launchRequest.getOwnerUserId(),
                        launchRequest.getMetaAccountId()
                ))
        );
        launchRequest.markRetryEnqueued(Instant.now());
    }

    private void executeLaunch(
            MetaAccountEntity account,
            String ownerUserId,
            MetaFullLaunchRequestEntity launchRequest,
            MetaFullLaunchRequest request
    ) {
        Timer.Sample launchTimer = Timer.start(meterRegistry);
        MetaLaunchStep step = MetaLaunchStep.ACCEPTED;
        String outcome = "failed";
        String campaignId = launchRequest.getMetaCampaignId();
        Map<String, String> adSetIds = new HashMap<>(stringMapFromJson(launchRequest.getMetaAdSetIdsJson()));
        Map<String, String> creativeIds = new HashMap<>(stringMapFromJson(launchRequest.getMetaCreativeIdsJson()));
        List<String> adIds = new ArrayList<>(stringListFromJson(launchRequest.getMetaAdIdsJson()));
        log.info(
                "Meta full launch started requestId={} accountId={} metaAccountId={} campaignName={} preset={} publish={} adSets={} creatives={} ads={} idempotencyKey={}",
                launchRequest.getId(),
                account.getId(),
                account.getMetaAccountId(),
                launchRequest.getCampaignName(),
                launchRequest.getPreset(),
                request.publish(),
                size(request.adSets()),
                size(request.creatives()),
                size(request.ads()),
                launchRequest.getIdempotencyKey()
        );
        try {
            if (!metaProperties.writeEnabled()) throw new IllegalStateException("Meta write operations are disabled");
            MetaFullLaunchJournal.requireAccount(launchRequest, account);
            restoreCreationReceipts(launchRequest, request);
            campaignId = launchRequest.getMetaCampaignId();
            adSetIds = new HashMap<>(stringMapFromJson(launchRequest.getMetaAdSetIdsJson()));
            creativeIds = new HashMap<>(stringMapFromJson(launchRequest.getMetaCreativeIdsJson()));
            adIds = new ArrayList<>(stringListFromJson(launchRequest.getMetaAdIdsJson()));
            if (journal.hasUnknown(launchRequest)) throw new IllegalStateException("Nieznany wynik operacji Meta wymaga sprawdzenia przed ponowieniem.");
            requireUncompensatedRound(launchRequest);
            validateBeforeRemoteCalls(account, launchRequest.getPreset(), request, true);
            pagePromotion.requireEligible(account, request.pageId());
            if (MetaLibraryLaunchBridge.usesLibrary(request)) {
                step = MetaLaunchStep.UPLOAD_OR_REUSE_ASSETS;
                launchRequest.markStep(step);
                request = libraryBridge.materialize(account, ownerUserId, request);
                validateBeforeRemoteCalls(account, launchRequest.getPreset(), request);
            }

            step = MetaLaunchStep.CREATE_CAMPAIGN;
            launchRequest.markStep(step);
            if (!hasText(campaignId)) {
                campaignId = journal.create(launchRequest, account, "campaign", "FULL_LAUNCH_CAMPAIGN_CREATE",
                        Map.of("name", launchRequest.getCampaignName(), "preset", launchRequest.getPreset()),
                        () -> createCampaign(account, launchRequest).getId());
                launchRequest.markCreatedCampaign(campaignId);
                log.info("Meta full launch campaign created requestId={} metaCampaignId={}",
                        launchRequest.getId(), campaignId);
            } else {
                log.info("Meta full launch campaign reused requestId={} metaCampaignId={}",
                        launchRequest.getId(), campaignId);
            }

            step = MetaLaunchStep.CREATE_ADSETS;
            launchRequest.markStep(step);
            final String confirmedCampaign = campaignId;
            final MetaFullLaunchRequest executionRequest = request;
            for (int index = 0; index < request.adSets().size(); index++) {
                var item = request.adSets().get(index); String key = referenceKey(item.name());
                if (!adSetIds.containsKey(key)) {
                    String id = journal.create(launchRequest, account, "adset:" + index, "FULL_LAUNCH_ADSET_CREATE",
                            Map.of("campaignId", campaignId, "request", item),
                            () -> createAdSets(account, confirmedCampaign, launchRequest.getPreset(), List.of(item), executionRequest.productSetId()).get(key));
                    adSetIds.put(key,id); launchRequest.markCreatedAdSets(toJson(adSetIds));
                }
            }

            step = MetaLaunchStep.UPLOAD_OR_REUSE_ASSETS;
            launchRequest.markStep(step);
            // Existing confirmed creatives need no additional upload/materialization.
            var pendingCreatives = request.creatives().stream().filter(c -> !stringMapFromJson(launchRequest.getMetaCreativeIdsJson()).containsKey(referenceKey(c.name()))).toList();
            Map<String,List<MetaAssetEntity>> assets = pendingCreatives.isEmpty() ? Map.of() : loadAssets(account, ownerUserId, pendingCreatives);
            step = MetaLaunchStep.CREATE_CREATIVES;
            launchRequest.markStep(step);
            for (int index = 0; index < request.creatives().size(); index++) {
                var item = request.creatives().get(index); String key = referenceKey(item.name());
                if (!creativeIds.containsKey(key)) {
                    String id = journal.create(launchRequest, account, "creative:" + index, "FULL_LAUNCH_CREATIVE_CREATE", item,
                            () -> createCreatives(account, ownerUserId, List.of(item), assets, executionRequest).get(key));
                    creativeIds.put(key,id); launchRequest.markCreatedCreatives(toJson(creativeIds));
                }
            }

            step = MetaLaunchStep.CREATE_ADS;
            launchRequest.markStep(step);
            final Map<String,String> confirmedAdSets = adSetIds, confirmedCreatives = creativeIds;
            for (int index = adIds.size(); index < request.ads().size(); index++) {
                var item = request.ads().get(index);
                String id = journal.create(launchRequest, account, "ad:" + index, "FULL_LAUNCH_AD_CREATE",
                        Map.of("request", item, "adSetId", adSetIds.get(referenceKey(item.adSetName())), "creativeId", creativeIds.get(referenceKey(item.creativeName()))),
                        () -> createAds(account, List.of(item), confirmedAdSets, confirmedCreatives).getFirst());
                adIds.add(id); launchRequest.markCreatedAds(toJson(adIds));
            }

            if (Boolean.TRUE.equals(request.publish())) {
                step = MetaLaunchStep.PUBLISH;
                launchRequest.markStep(step);
                publishCreatedObjects(account, launchRequest, campaignId, adSetIds.values(), adIds);
                log.info("Meta full launch published requestId={} metaCampaignId={}",
                        launchRequest.getId(), campaignId);
            }

            step = MetaLaunchStep.READBACK;
            launchRequest.markStep(step);
            readBackCreatedObjects(account, ownerUserId, campaignId);

            launchRequest.markCompleted(campaignId);
            outcome = "completed";
            log.info("Meta full launch completed requestId={} metaCampaignId={}",
                    launchRequest.getId(), campaignId);
        } catch (Exception exception) {
            launchRequest.markFailed(step, exception.getMessage());
            MetaApiErrorClassifier.MetaApiFailure failure = MetaApiErrorClassifier.classify(exception);
            log.warn(
                    "Meta full launch failed requestId={} step={} accountId={} metaAccountId={} metaCampaignId={} metaAdSetIds={} metaCreativeIds={} metaAdIds={} failureCode={} metaCode={} metaSubcode={} fbtraceId={} advice={} errorType={} error={}",
                    launchRequest.getId(),
                    step,
                    account.getId(),
                    account.getMetaAccountId(),
                    campaignId,
                    adSetIds.values(),
                    creativeIds.values(),
                    adIds,
                    failure.code(),
                    failure.metaCode(),
                    failure.metaSubcode(),
                    failure.fbTraceId(),
                    failure.advice(),
                    exception.getClass().getSimpleName(),
                    exceptionForLog(exception),
                    exception
            );
            if (!(exception instanceof MetaPagePromotionService.Blocked) && metaProperties.writeEnabled() && account.getMetaAccountId().equals(launchRequest.getExecutionMetaAccountId()))
                compensateCreatedObjects(account, launchRequest, campaignId, adSetIds.values(), adIds);
            scheduleNextRetryIfEligible(launchRequest, step, exception);
        } finally {
            recordLaunchMetrics(outcome, step, request.campaignType(), launchTimer);
        }
    }

    void restoreCreationReceipts(MetaFullLaunchRequestEntity launch, MetaFullLaunchRequest request) {
        var adSets = new HashMap<>(stringMapFromJson(launch.getMetaAdSetIdsJson()));
        var creatives = new HashMap<>(stringMapFromJson(launch.getMetaCreativeIdsJson()));
        var ads = new ArrayList<>(stringListFromJson(launch.getMetaAdIdsJson()));
        var indexedAds = new java.util.TreeMap<Integer,String>();
        for (var receipt : journal.steps(launch)) {
            if (!"COMPLETED".equals(receipt.status())) continue;
            String key = receipt.stepKey();
            if (key.equals("campaign")) launch.markCreatedCampaign(receipt.targetId());
            else if (key.startsWith("adset:")) adSets.put(referenceKey(request.adSets().get(Integer.parseInt(key.substring(6))).name()),receipt.targetId());
            else if (key.startsWith("creative:")) creatives.put(referenceKey(request.creatives().get(Integer.parseInt(key.substring(9))).name()),receipt.targetId());
            else if (key.startsWith("ad:")) indexedAds.put(Integer.parseInt(key.substring(3)),receipt.targetId());
        }
        for (var entry : indexedAds.entrySet()) {
            if (entry.getKey() > ads.size()) throw new IllegalStateException("Niepełna kolejność potwierdzeń reklam wymaga sprawdzenia.");
            if (entry.getKey() == ads.size()) ads.add(entry.getValue());
            else if (!ads.get(entry.getKey()).equals(entry.getValue())) throw new IllegalStateException("Sprzeczne potwierdzenie utworzenia reklamy.");
        }
        if (!adSets.isEmpty()) launch.markCreatedAdSets(toJson(adSets));
        if (!creatives.isEmpty()) launch.markCreatedCreatives(toJson(creatives));
        if (!ads.isEmpty()) launch.markCreatedAds(toJson(ads));
    }

    private void scheduleNextRetryIfEligible(
            MetaFullLaunchRequestEntity launchRequest,
            MetaLaunchStep failedStep,
            Exception exception
    ) {
        if (failedStep == MetaLaunchStep.ACCEPTED || journal.hasUnknown(launchRequest)) {
            return;
        }
        if (launchRequest.getRetryAttempts() >= fullLaunchRetryMaxAttempts) {
            return;
        }
        if (requiresCompensationBeforeRetry(launchRequest)) {
            return;
        }
        Duration delay = retryDelay(launchRequest.getRetryAttempts());
        launchRequest.scheduleRetry(
                Instant.now().plus(delay),
                "Scheduled retry after " + delay + " because " + exception.getClass().getSimpleName()
        );
    }

    private Duration retryDelay(int retryAttempts) {
        long multiplier = 1L << Math.min(Math.max(retryAttempts, 0), 10);
        Duration delay = fullLaunchRetryInitialDelay.multipliedBy(multiplier);
        return delay.compareTo(fullLaunchRetryMaxDelay) > 0 ? fullLaunchRetryMaxDelay : delay;
    }

    Campaign createCampaign(MetaAccountEntity account, MetaFullLaunchRequestEntity launchRequest)
            throws APIException {
        return rateLimiter.callWithLocalWait(account, "launch.campaign.create", () ->
                contextFactory.adAccountFor(account)
                        .createCampaign()
                        .setName(launchRequest.getCampaignName())
                        .setObjective(launchRequest.getPreset().metaObjective())
                        .setIsAdsetBudgetSharingEnabled(false)
                        .setStatus(Campaign.EnumStatus.VALUE_PAUSED)
                        .setSpecialAdCategories(List.<Campaign.EnumSpecialAdCategories>of())
                        .execute());
    }

    Map<String, String> createAdSets(MetaAccountEntity account, String campaignId, CampaignPreset preset,
                                     List<MetaFullLaunchAdSetRequest> requests) throws APIException {
        return createAdSets(account, campaignId, preset, requests, null);
    }

    Map<String, String> createAdSets(MetaAccountEntity account, String campaignId, CampaignPreset preset,
                                     List<MetaFullLaunchAdSetRequest> requests, String productSetId) throws APIException {
        if (requests == null || requests.isEmpty()) {
            throw new IllegalArgumentException("At least one adSet is required");
        }

        Map<String, String> adSetIds = new HashMap<>();
        for (MetaFullLaunchAdSetRequest request : requests) {
            String adSetName = requireText(request.name(), "adSet.name");
            var createAdSet = contextFactory.adAccountFor(account)
                    .createAdSet()
                    .setName(adSetName)
                    .setCampaignId(campaignId)
                    .setDailyBudget(request.dailyBudget() != null ? request.dailyBudget() : 5000L)
                    .setBidStrategy(AdSet.EnumBidStrategy.VALUE_LOWEST_COST_WITHOUT_CAP)
                    .setBillingEvent(MetaLaunchAdSetDefaults.billingEvent(request.billingEvent()))
                    .setOptimizationGoal(MetaLaunchAdSetDefaults.optimizationGoal(request.optimizationGoal(), preset))
                    .setDsaBeneficiary(dsaAdvertiser(account))
                    .setDsaPayor(dsaAdvertiser(account))
                    .setTargeting(MetaLaunchAdSetDefaults.targeting(request.targetingJson(), request.placement(), objectMapper));
            String promotedObject = MetaLaunchAdSetDefaults.promotedObject(request.promotedObjectJson(), account, preset, productSetId);
            if (hasText(promotedObject)) {
                createAdSet.setPromotedObject(promotedObject);
            }
            AdSet adSet = rateLimiter.callWithLocalWait(account, "launch.adset.create", () ->
                    createAdSet.setStatus(AdSet.EnumStatus.VALUE_PAUSED).execute());
            adSetIds.put(referenceKey(adSetName), adSet.getId());
        }
        return adSetIds;
    }

    Map<String, List<MetaAssetEntity>> loadAssets(MetaAccountEntity account, String ownerUserId,
                                                  List<MetaFullLaunchCreativeRequest> requests) {
        if (requests == null || requests.isEmpty()) {
            throw new IllegalArgumentException("At least one creative is required");
        }

        Map<String, List<MetaAssetEntity>> assets = new HashMap<>();
        for (MetaFullLaunchCreativeRequest request : requests) {
            String creativeName = requireText(request.name(), "creative.name");
            assets.put(
                    referenceKey(creativeName),
                    loadCreativeAssets(account, ownerUserId, MetaCreativeSpecFactory.requestedAssetIds(request), true)
            );
        }
        return assets;
    }

    Map<String, String> createCreatives(MetaAccountEntity account, String ownerUserId,
                                        List<MetaFullLaunchCreativeRequest> requests,
                                        Map<String, List<MetaAssetEntity>> assets,
                                        MetaFullLaunchRequest launchRequest) throws APIException {
        Map<String, String> creativeIds = new HashMap<>();
        for (MetaFullLaunchCreativeRequest request : requests) {
            String creativeName = requireText(request.name(), "creative.name");
            MetaCreativeSpecFactory.PreparedCreative prepared = MetaCreativeSpecFactory.prepare(
                    account,
                    request,
                    assets.get(referenceKey(creativeName)),
                    launchRequest.productCatalogId(),
                    launchRequest.productSetId(),
                    launchRequest.pageId()
            );
            String pageId = MetaCreativeSpecFactory.effectivePageId(account, launchRequest.pageId());
            MetaCreativeEntity creative = creativeRepository.save(MetaCreativeEntity.create(
                    MetaCreativeEntity.MetaCreativeCreation.builder()
                            .ownerUserId(ownerUserId)
                            .metaAccountId(account.getId())
                            .assetId(prepared.primaryAssetId())
                            .assetIdsJson(prepared.assetIdsJson())
                            .name(creativeName)
                            .headline(request.headline())
                            .primaryText(request.primaryText())
                            .description(request.description())
                            .cta(MetaCreativeRequestValidator.cta(request.cta(), "creative.cta"))
                            .landingUrl(landingUrl(request.format(), request.landingUrl(), "creative.landingUrl"))
                            .format(prepared.format())
                            .objectStorySpecJson(prepared.objectStorySpecJson())
                            .instantExperienceId(prepared.instantExperienceId())
                            .productCatalogId(prepared.productCatalogId())
                            .productSetId(prepared.productSetId())
                            .build()
            ));
            log.info(
                    "Creating Meta creative localCreativeId={} accountId={} metaAccountId={} name={} format={} assetIds={} pageId={} objectStorySpec={}",
                    creative.getId(),
                    account.getId(),
                    account.getMetaAccountId(),
                    creativeName,
                    prepared.format(),
                    prepared.assetIdsJson(),
                    pageId,
                    objectStorySpecSummary(prepared.objectStorySpecJson())
            );
            try {
                AdCreative created = creativeService.createMetaCreative(account, assets.get(referenceKey(creativeName)), creative);
                String metaCreativeId = metaCreativeId(created);
                if (!hasText(metaCreativeId)) {
                    throw new IllegalStateException("Meta creative response did not contain id");
                }
                creative.markCreated(metaCreativeId);
                creativeRepository.save(creative);
                creativeIds.put(referenceKey(creativeName), metaCreativeId);
                log.info("Meta creative created localCreativeId={} metaCreativeId={} name={}",
                        creative.getId(), metaCreativeId, creativeName);
            } catch (APIException | RuntimeException exception) {
                creative.markFailed(exception.getMessage());
                creativeRepository.save(creative);
                MetaApiErrorClassifier.MetaApiFailure failure = MetaApiErrorClassifier.classify(exception);
                log.warn(
                        "Meta creative creation failed localCreativeId={} accountId={} metaAccountId={} name={} format={} assetIds={} pageId={} objectStorySpec={} failureCode={} metaCode={} metaSubcode={} fbtraceId={} advice={} errorType={} error={}",
                        creative.getId(),
                        account.getId(),
                        account.getMetaAccountId(),
                        creativeName,
                        prepared.format(),
                        prepared.assetIdsJson(),
                        pageId,
                        objectStorySpecSummary(prepared.objectStorySpecJson()),
                        failure.code(),
                        failure.metaCode(),
                        failure.metaSubcode(),
                        failure.fbTraceId(),
                        failure.advice(),
                        exception.getClass().getSimpleName(),
                        exceptionForLog(exception),
                        exception
                );
                throw exception;
            }
        }
        return creativeIds;
    }

    List<String> createAds(MetaAccountEntity account, List<MetaFullLaunchAdRequest> requests,
                           Map<String, String> adSetIds, Map<String, String> creativeIds) throws APIException {
        if (requests == null || requests.isEmpty()) {
            throw new IllegalArgumentException("At least one ad is required");
        }

        List<String> adIds = new ArrayList<>();
        for (MetaFullLaunchAdRequest request : requests) {
            String adSetId = adSetIds.get(referenceKey(requireText(request.adSetName(), "ad.adSetName")));
            String creativeId = creativeIds.get(referenceKey(requireText(request.creativeName(), "ad.creativeName")));
            if (adSetId == null) {
                throw new IllegalArgumentException("Unknown adSetName: " + request.adSetName());
            }
            if (creativeId == null) {
                throw new IllegalArgumentException("Unknown creativeName: " + request.creativeName());
            }
            Ad ad = createAdWithMediaReadinessRetry(account, request, adSetId, creativeId);
            adIds.add(ad.getId());
        }
        return adIds;
    }

    private Ad createAdWithMediaReadinessRetry(
            MetaAccountEntity account,
            MetaFullLaunchAdRequest request,
            String adSetId,
            String creativeId
    ) throws APIException {
        int maxAttempts = Math.max(1, adCreateMediaReadinessMaxAttempts);
        for (int attempt = 1; attempt <= maxAttempts; attempt++) {
            try {
                return rateLimiter.callWithLocalWait(account, "launch.ad.create", () ->
                        contextFactory.adAccountFor(account)
                                .createAd()
                                .setName(requireText(request.name(), "ad.name"))
                                .setAdsetId(adSetId)
                                .setCreative("{\"creative_id\":\"" + escape(creativeId) + "\"}")
                                .setStatus(Ad.EnumStatus.VALUE_PAUSED)
                                .execute());
            } catch (APIException exception) {
                if (attempt >= maxAttempts || !isCarouselChildMediaReadinessError(exception)) {
                    throw exception;
                }
                Duration retryDelay = adCreateMediaReadinessRetryDelay.multipliedBy(attempt);
                log.warn(
                        "Meta ad create returned carousel media readiness error, retrying accountId={} metaAccountId={} adName={} adSetId={} creativeId={} attempt={}/{} delay={} error={}",
                        account.getId(),
                        account.getMetaAccountId(),
                        request.name(),
                        adSetId,
                        creativeId,
                        attempt,
                        maxAttempts,
                        retryDelay,
                        exceptionForLog(exception)
                );
                sleepBeforeRetry(retryDelay);
            }
        }
        throw new IllegalStateException("Unreachable Meta ad create retry state");
    }

    private void requireUncompensatedRound(MetaFullLaunchRequestEntity launch) {
        // Even a rolled-back queue delivery must not continue creating or reactivate after compensation.
        if (journal.steps(launch).stream().anyMatch(s -> s.stepKey().startsWith("status:" + launch.getRetryAttempts() + ":PAUSED:")))
            throw new IllegalStateException("Ta próba została już wstrzymana. Kontynuacja wymaga ponowienia zlecenia.");
    }

    void publishCreatedObjects(MetaAccountEntity account, MetaFullLaunchRequestEntity launch,
                               String campaignId, Collection<String> adSetIds, List<String> adIds) throws APIException {
        for (String id : adIds) statuses.set(launch, account, MetaFullLaunchStatusService.Kind.AD, id, true);
        for (String id : adSetIds) statuses.set(launch, account, MetaFullLaunchStatusService.Kind.ADSET, id, true);
        statuses.set(launch, account, MetaFullLaunchStatusService.Kind.CAMPAIGN, campaignId, true);
    }

    void compensateCreatedObjects(MetaAccountEntity account, MetaFullLaunchRequestEntity launch,
                                  String campaignId, Collection<String> adSetIds, List<String> adIds) {
        if (!hasText(campaignId) && (adSetIds == null || adSetIds.isEmpty()) && (adIds == null || adIds.isEmpty())) return;
        launch.markCompensationPending();
        List<String> failures = new ArrayList<>();
        // Stop the parent first; a child failure must not prevent attempting every remaining pause.
        pauseObject(account, launch, MetaFullLaunchStatusService.Kind.CAMPAIGN, campaignId, failures);
        if (adIds != null) for (String id : adIds) pauseObject(account, launch, MetaFullLaunchStatusService.Kind.AD, id, failures);
        if (adSetIds != null) for (String id : adSetIds) pauseObject(account, launch, MetaFullLaunchStatusService.Kind.ADSET, id, failures);
        if (failures.isEmpty()) launch.markCompensationCompleted("Confirmed paused status for created Meta objects");
        else launch.markCompensationFailed(String.join("; ", failures));
    }

    private void pauseObject(MetaAccountEntity account, MetaFullLaunchRequestEntity launch,
                             MetaFullLaunchStatusService.Kind kind, String id, List<String> failures) {
        if (!hasText(id)) return;
        try { statuses.set(launch, account, kind, id, false); }
        catch (RuntimeException e) { failures.add("Failed to confirm pause for " + kind + " " + id + ": " + e.getMessage()); }
    }

    void readBackCreatedObjects(MetaAccountEntity account, String ownerUserId, String campaignId) throws APIException {
        rateLimiter.withLaunchReadPacing(() -> {
        MetaManagedCampaignSummary campaign = campaignManagementService.getCampaign(account.getId(), ownerUserId, campaignId);
        List<MetaAdSetSummary> adSets = campaignManagementService.listCampaignAdSets(account.getId(), ownerUserId, campaignId);
        List<MetaAdSummary> ads = campaignManagementService.listCampaignAds(account.getId(), ownerUserId, campaignId);
        campaignCacheService.upsertSnapshot(
                account.getMetaAccountId(),
                List.of(toCampaignSummary(campaign)),
                adSets,
                ads,
                List.of()
        );
        return null;
        });
    }

    private MetaCampaignSummary toCampaignSummary(MetaManagedCampaignSummary campaign) {
        return new MetaCampaignSummary(
                campaign.id(),
                campaign.name(),
                campaign.objective(),
                campaign.status(),
                campaign.effectiveStatus(),
                campaign.createdTime()
        );
    }

    private String toJson(MetaFullLaunchRequest request) {
        return toJson((Object) request);
    }

    private String toJson(Object value) {
        try {
            return objectMapper.writeValueAsString(value);
        } catch (JsonProcessingException exception) {
            throw new IllegalArgumentException("Cannot serialize launch request", exception);
        }
    }

    private <T> T fromJson(String value, Class<T> type) {
        try {
            return objectMapper.readValue(value, type);
        } catch (JsonProcessingException exception) {
            throw new IllegalArgumentException("Cannot deserialize full launch request", exception);
        }
    }

    private Map<String, String> stringMapFromJson(String value) {
        if (!hasText(value)) {
            return new HashMap<>();
        }
        try {
            JsonNode node = objectMapper.readTree(value);
            Map<String, String> result = new HashMap<>();
            if (node.isObject()) {
                node.properties().forEach(entry -> result.put(entry.getKey(), entry.getValue().asText()));
                return result;
            }
            if (node.isArray()) {
                node.forEach(item -> result.put(item.asText(), item.asText()));
                return result;
            }
            throw new IllegalArgumentException("Stored Meta ID map must be a JSON object");
        } catch (JsonProcessingException exception) {
            throw new IllegalArgumentException("Cannot deserialize stored Meta ID map", exception);
        }
    }

    private List<String> stringListFromJson(String value) {
        if (!hasText(value)) {
            return new ArrayList<>();
        }
        try {
            return objectMapper.readValue(value, new TypeReference<>() {
            });
        } catch (JsonProcessingException exception) {
            throw new IllegalArgumentException("Cannot deserialize stored Meta ID list", exception);
        }
    }

    private static String requireText(String value, String fieldName) {
        if (!hasText(value)) {
            throw new IllegalArgumentException(fieldName + " is required");
        }
        return value.trim();
    }

    private static boolean hasText(String value) {
        return value != null && !value.isBlank();
    }

    private static String dsaAdvertiser(MetaAccountEntity account) {
        if (hasText(account.getName())) {
            return account.getName().trim();
        }
        return account.getMetaAccountId();
    }

    private static CampaignPreset effectivePreset(MetaFullLaunchRequest request) {
        if (request.preset() != null) {
            return request.preset();
        }
        if (request.campaignType() == MetaCampaignType.DPA) {
            return CampaignPreset.SALES;
        }
        return CampaignPreset.TRAFFIC;
    }

    private void validateBeforeRemoteCalls(MetaAccountEntity account, CampaignPreset preset, MetaFullLaunchRequest request) {
        validateBeforeRemoteCalls(account,preset,request,false);
    }
    private void validateBeforeRemoteCalls(MetaAccountEntity account, CampaignPreset preset, MetaFullLaunchRequest request, boolean acceptedExecution) {
        if (request.adSets() == null || request.adSets().isEmpty()) {
            throw new IllegalArgumentException("At least one adSet is required");
        }
        if (request.creatives() == null || request.creatives().isEmpty()) {
            throw new IllegalArgumentException("At least one creative is required");
        }
        if (request.ads() == null || request.ads().isEmpty()) {
            throw new IllegalArgumentException("At least one ad is required");
        }
        // Strona marki ze zlecenia: zły format odrzucamy przed jakimkolwiek odczytem czy zapisem w Meta.
        MetaCreativeRequestValidator.pageId(request.pageId(), "pageId");
        if (request.campaignType() == MetaCampaignType.DPA && !hasText(request.productSetId())) {
            throw new IllegalArgumentException("productSetId is required for DPA launches");
        }
        if (request.campaignType() == MetaCampaignType.DPA && effectivePreset(request) != CampaignPreset.SALES) {
            throw new IllegalArgumentException("preset SALES is required for DPA launches");
        }
        if (request.campaignType() == MetaCampaignType.DPA && request.creatives().stream()
                .anyMatch(creative -> creative.format() != MetaCreativeFormat.DPA_CATALOG)) {
            throw new IllegalArgumentException("DPA launches require DPA_CATALOG creatives");
        }
        Set<String> adSetNames = validateAdSets(account, preset, request.adSets(), request.productSetId());
        Set<String> creativeNames = validateCreatives(account, request, acceptedExecution);
        validateAds(request.ads(), adSetNames, creativeNames);
    }

    private List<String> validationWarnings(MetaFullLaunchRequest request) {
        List<String> warnings = new ArrayList<>();
        if (Boolean.TRUE.equals(request.publish())) {
            warnings.add("publish=true will activate campaign, ad sets and ads after creation");
        }
        if (request.campaignType() == MetaCampaignType.DPA) {
            warnings.add("DPA launch assumes productCatalogId/productSetId already exist and are usable by the Meta account");
        }
        if (request.creatives() != null && request.creatives().stream().anyMatch(creative -> creative.format() == MetaCreativeFormat.COLLECTION)) {
            warnings.add("COLLECTION creatives assume instantExperienceId already exists and belongs to the configured page/account");
        }
        return warnings;
    }

    private Set<String> validateAdSets(
            MetaAccountEntity account,
            CampaignPreset preset,
            List<MetaFullLaunchAdSetRequest> adSets,
            String productSetId
    ) {
        Set<String> names = new HashSet<>();
        for (MetaFullLaunchAdSetRequest adSet : adSets) {
            String name = referenceKey(requireText(adSet.name(), "adSet.name"));
            if (!names.add(name)) {
                throw new IllegalArgumentException("Duplicate adSet.name: " + adSet.name().trim());
            }
            if (adSet.dailyBudget() != null && adSet.dailyBudget() <= 0) {
                throw new IllegalArgumentException("adSet.dailyBudget must be greater than zero");
            }
            validateOptionalJsonObject(adSet.targetingJson(), "adSet.targetingJson");
            MetaLaunchAdSetDefaults.targeting(adSet.targetingJson(), adSet.placement(), objectMapper);
            validateOptionalJsonObject(adSet.promotedObjectJson(), "adSet.promotedObjectJson");
            MetaLaunchAdSetDefaults.validateSalesPromotedObject(
                    account,
                    preset,
                    hasText(adSet.promotedObjectJson()),
                    productSetId
            );
        }
        return names;
    }

    private void validateOptionalJsonObject(String value, String fieldName) {
        if (!hasText(value)) {
            return;
        }
        try {
            JsonNode node = objectMapper.readTree(value);
            if (!node.isObject()) {
                throw new IllegalArgumentException(fieldName + " must be a JSON object");
            }
        } catch (JsonProcessingException exception) {
            throw new IllegalArgumentException(fieldName + " must be valid JSON", exception);
        }
    }

    private Set<String> validateCreatives(MetaAccountEntity account, MetaFullLaunchRequest request, boolean acceptedExecution) {
        Set<String> names = new HashSet<>();
        List<MetaFullLaunchCreativeRequest> creatives = request.creatives();
        boolean library = MetaLibraryLaunchBridge.usesLibrary(request);
        if (library) {
            if(acceptedExecution) libraryBridge.validateAccepted(account, request);
            else libraryBridge.validate(account, request);
        }
        for (MetaFullLaunchCreativeRequest creative : creatives) {
            String name = referenceKey(requireText(creative.name(), "creative.name"));
            if (!names.add(name)) {
                throw new IllegalArgumentException("Duplicate creative.name: " + creative.name().trim());
            }
            landingUrl(creative.format(), creative.landingUrl(), "creative.landingUrl");
            MetaCreativeRequestValidator.cta(creative.cta(), "creative.cta");
            if (library) continue;
            List<MetaAssetEntity> assets = loadCreativeAssets(
                    account,
                    account.getOwnerUserId(),
                    MetaCreativeSpecFactory.requestedAssetIds(creative),
                    false
            );
            MetaCreativeSpecFactory.prepare(
                    account,
                    creative,
                    assets,
                    request.productCatalogId(),
                    request.productSetId(),
                    request.pageId()
            );
        }
        return names;
    }

    private List<MetaAssetEntity> loadCreativeAssets(
            MetaAccountEntity account,
            String ownerUserId,
            List<UUID> assetIds,
            boolean materializeMissing
    ) {
        List<MetaAssetEntity> assets = new ArrayList<>();
        for (UUID assetId : assetIds) {
            MetaAssetEntity asset = assetRepository.findByIdAndOwnerUserIdAndMetaAccountId(
                            assetId,
                            ownerUserId,
                            account.getId()
                    )
                    .orElseGet(() -> materializeMissing
                            ? assetUploadService.ensureUploadedForAccount(account, ownerUserId, assetId)
                            : assetRepository.findByIdAndOwnerUserId(assetId, ownerUserId)
                            .orElseThrow(() -> new MetaResourceNotFoundException("Meta asset not found: " + assetId)));
            assets.add(asset);
        }
        return assets;
    }

    private static void validateAds(
            List<MetaFullLaunchAdRequest> ads,
            Set<String> adSetNames,
            Set<String> creativeNames
    ) {
        for (MetaFullLaunchAdRequest ad : ads) {
            requireText(ad.name(), "ad.name");
            String adSetName = referenceKey(requireText(ad.adSetName(), "ad.adSetName"));
            String creativeName = referenceKey(requireText(ad.creativeName(), "ad.creativeName"));
            if (!adSetNames.contains(adSetName)) {
                throw new IllegalArgumentException("Unknown adSetName: " + ad.adSetName());
            }
            if (!creativeNames.contains(creativeName)) {
                throw new IllegalArgumentException("Unknown creativeName: " + ad.creativeName());
            }
        }
    }

    private static String referenceKey(String value) {
        return requireText(value, "name");
    }

    private static String landingUrl(MetaCreativeFormat format, String value, String fieldName) {
        return MetaCreativeRequestValidator.landingUrl(format, value, fieldName);
    }

    private static String escape(String value) {
        return value == null ? "" : value.replace("\\", "\\\\").replace("\"", "\\\"");
    }

    private void recordLaunchMetrics(String outcome, MetaLaunchStep step, MetaCampaignType campaignType, Timer.Sample launchTimer) {
        String campaignTypeTag = campaignType != null ? campaignType.name() : MetaCampaignType.TEST.name();
        meterRegistry.counter(
                "meta_full_launch_total",
                "outcome",
                outcome,
                "step",
                step != null ? step.name() : MetaLaunchStep.FAILED.name(),
                "campaign_type",
                campaignTypeTag
        ).increment();
        launchTimer.stop(Timer.builder("meta_full_launch_duration")
                .tag("outcome", outcome)
                .tag("campaign_type", campaignTypeTag)
                .register(meterRegistry));
    }
}
