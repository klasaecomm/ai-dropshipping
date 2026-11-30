package dev.aidropshipping.metaadsexchange.automation.application;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import dev.aidropshipping.metaadsexchange.automation.domain.PerformanceSnapshot;
import dev.aidropshipping.metaadsexchange.automation.domain.RuleAction;
import dev.aidropshipping.metaadsexchange.automation.domain.RuleRecommendation;
import dev.aidropshipping.metaadsexchange.automation.domain.RuleThresholds;
import dev.aidropshipping.metaadsexchange.automation.persistence.AutomationActionExecutionEntity;
import dev.aidropshipping.metaadsexchange.automation.persistence.AutomationActionExecutionRepository;
import dev.aidropshipping.metaadsexchange.automation.persistence.AutomationPolicyEntity;
import dev.aidropshipping.metaadsexchange.automation.persistence.AutomationPolicyRepository;
import dev.aidropshipping.metaadsexchange.automation.persistence.AutomationPolicyScope;
import dev.aidropshipping.metaadsexchange.automation.persistence.AutomationRecommendationEntity;
import dev.aidropshipping.metaadsexchange.automation.persistence.AutomationRecommendationRepository;
import dev.aidropshipping.metaadsexchange.automation.persistence.AutomationRecommendationStatus;
import dev.aidropshipping.metaadsexchange.automation.persistence.AutomationSeverity;
import dev.aidropshipping.metaadsexchange.automation.persistence.MarketingCohortRepository;
import dev.aidropshipping.metaadsexchange.automation.persistence.MarketingQualitySnapshotEntity;
import dev.aidropshipping.metaadsexchange.automation.persistence.MarketingQualitySnapshotRepository;
import dev.aidropshipping.metaadsexchange.meta.application.MetaAccountService;
import dev.aidropshipping.metaadsexchange.meta.application.MetaAdManagementResult;
import dev.aidropshipping.metaadsexchange.meta.application.MetaAdManagementService;
import dev.aidropshipping.metaadsexchange.meta.application.MetaAdsCommand;
import dev.aidropshipping.metaadsexchange.meta.application.MetaAdsCommandType;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAccountEntity;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAdSetRepository;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaCampaignRepository;
import dev.aidropshipping.metaadsexchange.web.dto.AutomationApproveRequest;
import dev.aidropshipping.metaadsexchange.web.dto.AutomationEvaluateRequest;
import dev.aidropshipping.metaadsexchange.web.dto.AutomationSubmitRecommendationRequest;
import dev.aidropshipping.metaadsexchange.automation.persistence.AutomationRecommendationSource;
import dev.aidropshipping.metaadsexchange.web.dto.AutomationRejectRequest;

import java.math.RoundingMode;
import java.time.LocalDate;
import java.time.Instant;
import java.time.ZoneId;
import java.util.HashSet;
import java.util.Objects;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Optional;
import java.util.UUID;

@Service
@Slf4j
@RequiredArgsConstructor
public class AutomationRecommendationService {

    private final MetaAccountService accountService;
    private final PerformanceRuleEngine ruleEngine;
    private final MarketingQualityService qualityService;
    private final QualityDecisionPreflight qualityPreflight;
    private final MarketingQualitySnapshotRepository snapshotRepository;
    private final MarketingCohortRepository cohortRepository;
    private final AutomationPolicyRepository policyRepository;
    private final AutomationRecommendationRepository recommendationRepository;
    private final AutomationActionExecutionRepository executionRepository;
    private final MetaAdManagementService managementService;
    private final MetaAdSetRepository adSetRepository;
    private final MetaCampaignRepository campaignRepository;
    private final AlertService alertService;
    private final ObjectMapper objectMapper;
    private final PlatformTransactionManager transactionManager;

    @Transactional
    public List<AutomationRecommendationEntity> evaluate(UUID accountId, String ownerUserId, AutomationEvaluateRequest request) {
        AutomationEvaluateRequest effectiveRequest = request != null
                ? request
                : new AutomationEvaluateRequest(null, null, null, null, null, List.of(), null, null);
        MetaAccountEntity account = accountService.get(accountId, ownerUserId);
        DateRange dateRange = resolveDateRange(effectiveRequest.dateFrom(), effectiveRequest.dateTo(), AccountDay.today(account));
        validateExpansionCountryCodes(effectiveRequest);
        List<AutomationPolicyEntity> activePolicies = effectiveRequest.thresholds() == null
                ? policyRepository.findAllByOwnerUserIdAndMetaAccountIdAndEnabledTrueAndDeletedAtIsNullOrderByUpdatedAtDesc(ownerUserId, accountId)
                : List.of();

        var seenScopes = new HashSet<Scope>();
        List<MarketingQualitySnapshotEntity> snapshots = snapshotRepository
                .findAllByOwnerUserIdAndMetaAccountIdAndSnapshotDateBetweenOrderBySnapshotDateDesc(
                        ownerUserId,
                        accountId,
                        dateRange.from(),
                        dateRange.to()
                )
                .stream()
                .filter(snapshot -> matches(effectiveRequest, snapshot))
                .filter(snapshot -> seenScopes.add(scopeKey(snapshot)))
                .filter(snapshot -> snapshot.qualityEvidence()!=null && snapshot.qualityEvidence().freshAt(Instant.now()))
                .toList();

        if (snapshots.isEmpty()) throw new IllegalArgumentException("No fresh verified quality data; refresh campaign and payment data first");
        List<AutomationRecommendationEntity> evaluated = new ArrayList<>();
        List<AutomationRecommendationEntity> newlyCreated = new ArrayList<>();
        for (MarketingQualitySnapshotEntity snapshot : snapshots) {
            qualityService.validateForDecision(accountId,ownerUserId,snapshot);
            RuleThresholds thresholds = effectiveThresholds(
                    effectiveRequest,
                    activePolicies,
                    account.getMetaAccountId(),
                    snapshot
            );
            MarketingQualitySnapshotEntity previous = previousSnapshot(snapshot);

            List<RuleRecommendation> recommendations = ruleEngine.evaluate(
                    new PerformanceSnapshot(
                            snapshot.getMetaAdsetId(),
                            snapshot.getMetaCampaignId(),
                            snapshot.getCountryCode(),
                            snapshot.getMetaAdId(),
                            snapshot.toMetrics(),
                            previous != null ? previous.toMetrics() : null
                    ),
                    thresholds,
                    currentDay(snapshot)
            );

            for (RuleRecommendation recommendation : recommendations) {
                if (recommendation.action() == RuleAction.KEEP) {
                    continue;
                }
                if (recommendation.action() == RuleAction.SCALE_WINNER && hasUnhealthyCohort(ownerUserId, accountId, snapshot)) {
                    evaluated.add(saveRecommendation(snapshot, RuleAction.ALERT, "Cohort tracking",
                            "Scaling blocked because cohort quality is unhealthy", null, AutomationSeverity.HIGH, effectiveRequest, newlyCreated, thresholds));
                    continue;
                }
                evaluated.add(saveRecommendation(snapshot, recommendation.action(), recommendation.module(),
                        recommendation.reason(), recommendation.suggestedBudgetMultiplier(),
                        severity(recommendation.action()), effectiveRequest, newlyCreated, thresholds));
                if (recommendation.action() == RuleAction.SCALE_WINNER && hasExpansionCountries(effectiveRequest)) {
                    evaluated.add(saveRecommendation(snapshot, RuleAction.EXPAND_COUNTRIES, "Country expansion",
                            "Winner is healthy and configured expansion countries are available",
                            recommendation.suggestedBudgetMultiplier(), AutomationSeverity.MEDIUM, effectiveRequest, newlyCreated, thresholds));
                }
            }
        }
        newlyCreated.forEach(alertService::recommendationCreated);
        return evaluated;
    }

    public List<AutomationRecommendationEntity> list(UUID accountId, String ownerUserId, AutomationRecommendationStatus status) {
        accountService.get(accountId, ownerUserId);
        if (status != null) {
            return recommendationRepository.findAllByOwnerUserIdAndMetaAccountIdAndStatusOrderByCreatedAtDesc(ownerUserId, accountId, status);
        }
        return recommendationRepository.findAllByOwnerUserIdAndMetaAccountIdOrderByCreatedAtDesc(ownerUserId, accountId);
    }

    public AutomationRecommendationEntity get(UUID accountId, String ownerUserId, UUID recommendationId) {
        accountService.get(accountId, ownerUserId);
        return recommendationRepository.findByIdAndOwnerUserIdAndMetaAccountId(recommendationId, ownerUserId, accountId)
                .orElseThrow(() -> new IllegalArgumentException("Automation recommendation not found: " + recommendationId));
    }

    // Commit the claim before calling Meta. A retry can inspect it but must never dispatch it again.
    @Transactional(propagation = Propagation.NOT_SUPPORTED)
    public AutomationActionExecutionEntity approve(UUID accountId, String ownerUserId, UUID recommendationId, AutomationApproveRequest request) {
        AutomationApproveRequest effectiveRequest = request != null
                ? request
                : new AutomationApproveRequest(null, null, List.of(), null, null, null);
        accountService.get(accountId, ownerUserId);
        String key = hasText(effectiveRequest.idempotencyKey()) ? effectiveRequest.idempotencyKey() : "recommendation:" + recommendationId;
        var replay = executionRepository.findByOwnerUserIdAndIdempotencyKey(ownerUserId, key);
        if (replay.isPresent() && !recommendationId.equals(replay.get().getRecommendationId()))
            throw new IllegalArgumentException("idempotencyKey is already used by another recommendation");
        if (replay.isEmpty()) replay = executionRepository.findFirstByRecommendationIdOrderByCreatedAtAsc(recommendationId);
        if (replay.isPresent()) {
            if (!ownerUserId.equals(replay.get().getOwnerUserId()) || !accountId.equals(replay.get().getMetaAccountId()))
                throw new IllegalArgumentException("Automation recommendation not found: " + recommendationId);
            return replay.get();
        }
        var claim = inNewTransaction().execute(status -> claimApproval(accountId, ownerUserId, recommendationId, effectiveRequest));
        if (claim.expired()) throw new AutomationRecommendationExpiredException("Recommendation expired");
        if (claim.command() == null) return claim.execution();

        var execution = dispatchClaim(claim);
        // Notifications must not roll back a completed external action or prevent recording its outcome.
        try {
            alertService.recommendationApproved(claim.recommendation(), execution);
            if (execution.getStatus() != dev.aidropshipping.metaadsexchange.automation.persistence.AutomationActionExecutionStatus.COMPLETED)
                alertService.executionFailed(claim.recommendation(), execution);
        } catch (RuntimeException exception) {
            log.error("Unable to record execution notification for {}", execution.getId());
        }
        return execution;
    }

    AutomationActionExecutionEntity dispatchClaim(ApprovalClaim claim) {
        UUID accountId = claim.execution().getMetaAccountId();
        String ownerUserId = claim.execution().getOwnerUserId();
        UUID recommendationId = claim.recommendation().getId();
        return inNewTransaction().execute(status -> {
            // Recovery uses this same lock. A delayed worker cannot dispatch after a recovery decision,
            // and an in-flight dispatch must finish or roll back before recovery reads the provider.
            recommendationRepository.findForApproval(recommendationId, ownerUserId, accountId).orElseThrow();
            var current = executionRepository.findById(claim.execution().getId()).orElseThrow();
            if (current.getStatus() != dev.aidropshipping.metaadsexchange.automation.persistence.AutomationActionExecutionStatus.EXECUTING)
                return current;
            var account = accountService.getForLaunchExecution(accountId, ownerUserId);
            if (!account.getMetaAccountId().equals(current.getExecutionMetaAccountId()))
                return finishApproval(claim, MetaAdManagementResult.rejected("Konto wykonania zmieniło się po zatwierdzeniu rekomendacji."));
            MetaAdManagementResult result;
            try {
                result = managementService.execute(claim.command());
                if (result == null) result = MetaAdManagementResult.failed("Meta returned no execution outcome");
            } catch (RuntimeException exception) {
                result = MetaAdManagementResult.failed(dev.aidropshipping.metaadsexchange.meta.application.MetaApiErrorClassifier.writeFailureDescription(exception));
            }
            return finishApproval(claim, result);
        });
    }

    private TransactionTemplate inNewTransaction() {
        var transaction = new TransactionTemplate(transactionManager);
        transaction.setPropagationBehavior(TransactionDefinition.PROPAGATION_REQUIRES_NEW);
        return transaction;
    }

    private ApprovalClaim claimApproval(UUID accountId, String owner, UUID recommendationId, AutomationApproveRequest request) {
        var recommendation = recommendationRepository.findForApproval(recommendationId, owner, accountId)
                .orElseThrow(() -> new IllegalArgumentException("Automation recommendation not found: " + recommendationId));
        String idempotencyKey = hasText(request.idempotencyKey()) ? request.idempotencyKey() : "recommendation:" + recommendationId;
        var existing = executionRepository.findByOwnerUserIdAndIdempotencyKey(owner, idempotencyKey);
        if (existing.isPresent()) {
            if (!existing.get().getRecommendationId().equals(recommendationId))
                throw new IllegalArgumentException("idempotencyKey is already used by another recommendation");
            return new ApprovalClaim(recommendation, existing.get(), null, false);
        }
        var priorAttempt = executionRepository.findFirstByRecommendationIdOrderByCreatedAtAsc(recommendationId);
        if (priorAttempt.isPresent()) return new ApprovalClaim(recommendation, priorAttempt.get(), null, false);
        if (recommendation.isExpired()) {
            recommendation.expire();
            recommendationRepository.save(recommendation);
            return new ApprovalClaim(recommendation, null, null, true);
        }
        if (!isExecutableAction(recommendation.getAction()))
            throw new IllegalArgumentException("Recommendation action cannot be approved: " + recommendation.getAction());
        validateApprovalInputs(recommendation, request);
        if (recommendation.isExternal()) validateExternalTarget(accountId, recommendation);
        else validateDecisionEvidence(accountId, owner, recommendation);
        var command = toCommand(recommendation, request, idempotencyKey);
        recommendation.approve(owner);
        recommendation.markExecuting();
        var execution = AutomationActionExecutionEntity.start(recommendation, idempotencyKey, toJson(request));
        execution.pinExecutionAccount(accountService.get(accountId, owner).getMetaAccountId());
        execution.recordCommand(toJson(command));
        execution = executionRepository.save(execution);
        recommendationRepository.save(recommendation);
        return new ApprovalClaim(recommendation, execution, command, false);
    }

    private AutomationActionExecutionEntity finishApproval(ApprovalClaim claim, MetaAdManagementResult result) {
        var recommendation = recommendationRepository.findForApproval(claim.recommendation().getId(),
                claim.recommendation().getOwnerUserId(), claim.recommendation().getMetaAccountId()).orElseThrow();
        var execution = executionRepository.findById(claim.execution().getId()).orElseThrow();
        if (execution.getStatus() != dev.aidropshipping.metaadsexchange.automation.persistence.AutomationActionExecutionStatus.EXECUTING)
            return execution;
        if (result.status() == MetaAdManagementResult.Status.COMPLETED || result.status() == MetaAdManagementResult.Status.DUPLICATE) {
            execution.complete(result.targetId());
            recommendation.markCompleted();
        } else if (result.status() == MetaAdManagementResult.Status.WRITE_DISABLED || result.status() == MetaAdManagementResult.Status.NOT_CONFIGURED || result.status() == MetaAdManagementResult.Status.REJECTED) {
            execution.fail(result.message());
            recommendation.markFailed(result.message());
        } else {
            execution.recordKnownTarget(result.targetId());
            execution.markUncertain(result.message());
            recommendation.markUncertain(result.message());
        }
        recommendationRepository.save(recommendation);
        return executionRepository.save(execution);
    }

    record ApprovalClaim(AutomationRecommendationEntity recommendation, AutomationActionExecutionEntity execution,
                                 MetaAdsCommand command, boolean expired) {}

    @Transactional
    public AutomationRecommendationEntity reject(UUID accountId, String ownerUserId, UUID recommendationId, AutomationRejectRequest request) {
        accountService.get(accountId,ownerUserId);
        AutomationRecommendationEntity recommendation = recommendationRepository.findForApproval(recommendationId,ownerUserId,accountId)
                .orElseThrow(()->new IllegalArgumentException("Automation recommendation not found: " + recommendationId));
        recommendation.reject(ownerUserId, request != null ? request.reason() : null);
        return recommendationRepository.save(recommendation);
    }

    private AutomationRecommendationEntity saveRecommendation(
            MarketingQualitySnapshotEntity snapshot,
            RuleAction action,
            String module,
            String reason,
            java.math.BigDecimal multiplier,
            AutomationSeverity severity,
            AutomationEvaluateRequest request,
            List<AutomationRecommendationEntity> newlyCreated,
            RuleThresholds thresholds
    ) {
        RecommendationTarget target = executableTarget(snapshot, action, module, reason, severity);
        var existing = recommendationRepository.findFirstByOwnerUserIdAndMetaAccountIdAndQualitySnapshotIdAndActionAndStatus(
                snapshot.getOwnerUserId(),
                snapshot.getMetaAccountId(),
                snapshot.getId(),
                target.action(),
                AutomationRecommendationStatus.PENDING_APPROVAL
        );
        if (existing.isPresent()) {
            if (Objects.equals(existing.get().getQualitySnapshotRevision(),snapshot.getRevision())
                    && Objects.equals(existing.get().getEvaluationThresholdsJson(),toJson(thresholds))) return existing.get();
            existing.get().expire();
            recommendationRepository.saveAndFlush(existing.get());
        }
        AutomationRecommendationEntity recommendation = recommendationRepository.save(AutomationRecommendationEntity.create(
                AutomationRecommendationEntity.AutomationRecommendationCreation.builder()
                        .ownerUserId(snapshot.getOwnerUserId())
                        .metaAccountId(snapshot.getMetaAccountId())
                        .qualitySnapshotId(snapshot.getId())
                        .qualitySnapshotRevision(snapshot.getRevision())
                        .evaluationThresholdsJson(toJson(thresholds))
                        .action(target.action())
                        .severity(target.severity())
                        .moduleName(target.module())
                        .reason(target.reason())
                        .multiplier(target.action() == RuleAction.ALERT ? null : multiplier)
                        .metaCampaignId(snapshot.getMetaCampaignId())
                        .metaAdsetId(snapshot.getMetaAdsetId())
                        .metaAdId(snapshot.getMetaAdId())
                        .countryCode(snapshot.getCountryCode())
                        .expansionCountryCodes(target.action() == RuleAction.EXPAND_COUNTRIES ? expansionCountryCodesCsv(request) : null)
                        .productId(snapshot.getProductId())
                        .brandId(snapshot.getBrandId())
                        .expiresAt(request.expiresAt())
                        .build()
        ));
        newlyCreated.add(recommendation);
        return recommendation;
    }

    /**
     * Propozycja z zewnątrz (opinia AI w panelu). Nie ma dowodu z silnika reguł, więc
     * zatwierdzenie sprawdza tylko, czy cel nadal należy do konta. Jedna oczekująca propozycja
     * na (moduł, akcja, cel): nowsza wygasza starszą, żeby lista nie rosła co godzinę.
     */
    @Transactional
    public AutomationRecommendationEntity submit(UUID accountId, String ownerUserId, AutomationSubmitRecommendationRequest request) {
        var account = accountService.get(accountId, ownerUserId);
        if (request == null || request.action() == null) throw new IllegalArgumentException("action is required");
        if (request.action() == RuleAction.KEEP) throw new IllegalArgumentException("KEEP is not a recommendation");
        if (!hasText(request.moduleName())) throw new IllegalArgumentException("moduleName is required");
        if (!hasText(request.reason())) throw new IllegalArgumentException("reason is required");
        if (!hasText(request.metaCampaignId())) throw new IllegalArgumentException("metaCampaignId is required");
        if (campaignRepository.findByAdAccountIdAndMetaCampaignId(account.getMetaAccountId(), request.metaCampaignId().trim()).isEmpty())
            throw new IllegalArgumentException("Campaign does not belong to the account: " + request.metaCampaignId());
        RuleAction action = request.action();
        if (isExecutableAction(action)) {
            if (requiresAdSet(action) && !hasText(request.metaAdsetId()))
                throw new IllegalArgumentException(action + " requires metaAdsetId");
            if ((action == RuleAction.PAUSE_AD || action == RuleAction.ROTATE_CREATIVE) && !hasText(request.metaAdId()))
                throw new IllegalArgumentException(action + " requires metaAdId");
        }
        String module = request.moduleName().trim();
        for (var pending : recommendationRepository.findAllByOwnerUserIdAndMetaAccountIdAndStatusOrderByCreatedAtDesc(
                ownerUserId, accountId, AutomationRecommendationStatus.PENDING_APPROVAL)) {
            if (pending.isExternal() && pending.getAction() == action && module.equals(pending.getModuleName())
                    && Objects.equals(pending.getMetaCampaignId(), normalize(request.metaCampaignId()))
                    && Objects.equals(pending.getMetaAdsetId(), normalize(request.metaAdsetId()))
                    && Objects.equals(pending.getMetaAdId(), normalize(request.metaAdId()))) {
                pending.expire();
                recommendationRepository.save(pending);
            }
        }
        return recommendationRepository.save(AutomationRecommendationEntity.create(
                AutomationRecommendationEntity.AutomationRecommendationCreation.builder()
                        .ownerUserId(ownerUserId)
                        .metaAccountId(accountId)
                        .action(action)
                        .severity(request.severity() != null ? request.severity() : AutomationSeverity.MEDIUM)
                        .moduleName(module)
                        .source(AutomationRecommendationSource.EXTERNAL)
                        .reason(request.reason().trim().length() > 1000 ? request.reason().trim().substring(0, 1000) : request.reason().trim())
                        .metaCampaignId(request.metaCampaignId())
                        .metaAdsetId(request.metaAdsetId())
                        .metaAdId(request.metaAdId())
                        .productId(request.productId())
                        .brandId(request.brandId())
                        .expiresAt(request.expiresAt())
                        .build()
        ));
    }

    private static String normalize(String value) {
        return value != null && !value.isBlank() ? value : null;
    }

    private void validateExternalTarget(UUID accountId, AutomationRecommendationEntity recommendation) {
        var account = accountService.get(accountId, recommendation.getOwnerUserId());
        if (!hasText(recommendation.getMetaCampaignId())
                || campaignRepository.findByAdAccountIdAndMetaCampaignId(account.getMetaAccountId(), recommendation.getMetaCampaignId()).isEmpty())
            throw new IllegalArgumentException("Recommendation target campaign no longer belongs to the account");
        if (recommendation.getAction() == RuleAction.PAUSE_AD && !hasText(recommendation.getMetaAdId()))
            throw new IllegalArgumentException("Recommendation has no metaAdId");
    }

    private void validateDecisionEvidence(UUID accountId, String owner, AutomationRecommendationEntity recommendation) {
        if (recommendation.getQualitySnapshotId()==null || recommendation.getQualitySnapshotRevision()==null
                || recommendation.getEvaluationThresholdsJson()==null)
            throw new IllegalArgumentException("Recommendation has no verified evidence; evaluate it again");
        var snapshot = snapshotRepository.findForDecision(recommendation.getQualitySnapshotId(),owner,accountId)
                .orElseThrow(()->new IllegalArgumentException("Recommendation quality evidence no longer exists"));
        qualityService.validateForDecision(accountId,owner,snapshot);
        if (!Objects.equals(recommendation.getQualitySnapshotRevision(),snapshot.getRevision())
                || !Objects.equals(recommendation.getMetaCampaignId(),snapshot.getMetaCampaignId())
                || !Objects.equals(recommendation.getMetaAdsetId(),snapshot.getMetaAdsetId())
                || !Objects.equals(recommendation.getMetaAdId(),snapshot.getMetaAdId())
                || !Objects.equals(recommendation.getCountryCode(),snapshot.getCountryCode())
                || !Objects.equals(recommendation.getProductId(),snapshot.getProductId())
                || !Objects.equals(recommendation.getBrandId(),snapshot.getBrandId()))
            throw new IllegalArgumentException("Recommendation evidence or target changed; evaluate it again");
        var latest = snapshotRepository.findFirstByOwnerUserIdAndMetaAccountIdAndMetaCampaignIdAndMetaAdsetIdAndMetaAdIdAndCountryCodeAndProductIdAndBrandIdOrderBySnapshotDateDesc(
                owner,accountId,snapshot.getMetaCampaignId(),snapshot.getMetaAdsetId(),snapshot.getMetaAdId(),
                snapshot.getCountryCode(),snapshot.getProductId(),snapshot.getBrandId()).orElseThrow();
        if (!Objects.equals(latest.getId(),snapshot.getId())) throw new IllegalArgumentException("Newer quality evidence exists; evaluate it again");
        RuleThresholds thresholds;
        try { thresholds = objectMapper.readValue(recommendation.getEvaluationThresholdsJson(),RuleThresholds.class); }
        catch (JsonProcessingException e) { throw new IllegalArgumentException("Recommendation evaluation context is invalid",e); }
        var previous = previousSnapshot(snapshot);
        qualityPreflight.verify(snapshot,previous);
        var actions = ruleEngine.evaluate(new PerformanceSnapshot(snapshot.getMetaAdsetId(),snapshot.getMetaCampaignId(),snapshot.getCountryCode(),
                snapshot.getMetaAdId(),snapshot.toMetrics(),previous==null ? null : previous.toMetrics()),thresholds,currentDay(snapshot));
        var expected = recommendation.getAction()==RuleAction.EXPAND_COUNTRIES ? RuleAction.SCALE_WINNER : recommendation.getAction();
        if (actions.stream().noneMatch(action->action.action()==expected))
            throw new IllegalArgumentException("Quality data no longer supports this action; evaluate it again");
        if ((expected==RuleAction.SCALE_WINNER || expected==RuleAction.INCREASE_BUDGET) && hasUnhealthyCohort(owner,accountId,snapshot))
            throw new IllegalArgumentException("Current cohort quality blocks scaling");
    }
    private MarketingQualitySnapshotEntity previousSnapshot(MarketingQualitySnapshotEntity snapshot) {
        return snapshotRepository.findFirstByOwnerUserIdAndMetaAccountIdAndMetaCampaignIdAndMetaAdsetIdAndMetaAdIdAndCountryCodeAndProductIdAndBrandIdAndSnapshotDateBeforeOrderBySnapshotDateDesc(
                snapshot.getOwnerUserId(),snapshot.getMetaAccountId(),snapshot.getMetaCampaignId(),snapshot.getMetaAdsetId(),snapshot.getMetaAdId(),
                snapshot.getCountryCode(),snapshot.getProductId(),snapshot.getBrandId(),snapshot.getSnapshotDate())
                .filter(previous->previous.getSnapshotDate().equals(snapshot.getSnapshotDate().minusDays(1)))
                .filter(previous->previous.qualityEvidence()!=null && previous.qualityEvidence().freshAt(Instant.now()))
                .filter(previous->snapshot.qualityEvidence()!=null
                        && Objects.equals(previous.qualityEvidence().currency(),snapshot.qualityEvidence().currency())
                        && Objects.equals(previous.qualityEvidence().timezone(),snapshot.qualityEvidence().timezone())).orElse(null);
    }
    private record Scope(String campaign, String adset, String ad, String country, String product, String brand) {}
    private static Scope scopeKey(MarketingQualitySnapshotEntity snapshot) {
        return new Scope(snapshot.getMetaCampaignId(),snapshot.getMetaAdsetId(),snapshot.getMetaAdId(),
                snapshot.getCountryCode(),snapshot.getProductId(),snapshot.getBrandId());
    }
    private static boolean currentDay(MarketingQualitySnapshotEntity snapshot) {
        return snapshot.qualityEvidence()!=null && snapshot.getSnapshotDate().equals(LocalDate.now(ZoneId.of(snapshot.qualityEvidence().timezone())));
    }

    private static RecommendationTarget executableTarget(
            MarketingQualitySnapshotEntity snapshot,
            RuleAction action,
            String module,
            String reason,
            AutomationSeverity severity
    ) {
        if (requiresAdSet(action) && !hasText(snapshot.getMetaAdsetId())) {
            return new RecommendationTarget(
                    RuleAction.ALERT,
                    AutomationSeverity.HIGH,
                    module,
                    reason + " but no metaAdsetId is available, so no Meta write action can be approved"
            );
        }
        if ((action == RuleAction.ROTATE_CREATIVE || action == RuleAction.PAUSE_AD) && !hasText(snapshot.getMetaAdId())) {
            return new RecommendationTarget(
                    RuleAction.ALERT,
                    AutomationSeverity.HIGH,
                    module,
                    reason + " but no metaAdId is available, so no creative rotation can be approved"
            );
        }
        return new RecommendationTarget(action, severity, module, reason);
    }

    private static boolean requiresAdSet(RuleAction action) {
        return switch (action) {
            case CUT_BUDGET, INCREASE_BUDGET, SCALE_WINNER, PAUSE_AD_SET, STOP_LOSS, EXPAND_COUNTRIES -> true;
            case ROTATE_CREATIVE, PAUSE_AD, ALERT, KEEP -> false;
        };
    }

    private static boolean isExecutableAction(RuleAction action) {
        return switch (action) {
            case CUT_BUDGET, INCREASE_BUDGET, SCALE_WINNER, PAUSE_AD_SET, STOP_LOSS, EXPAND_COUNTRIES, ROTATE_CREATIVE, PAUSE_AD -> true;
            case ALERT, KEEP -> false;
        };
    }

    private MetaAdsCommand toCommand(AutomationRecommendationEntity recommendation, AutomationApproveRequest request, String idempotencyKey) {
        MetaAdsCommandType type = switch (recommendation.getAction()) {
            case CUT_BUDGET -> MetaAdsCommandType.CUT_ADSET_DAILY_BUDGET;
            case INCREASE_BUDGET, SCALE_WINNER -> MetaAdsCommandType.INCREASE_ADSET_DAILY_BUDGET;
            case PAUSE_AD_SET, STOP_LOSS -> MetaAdsCommandType.PAUSE_ADSET;
            case EXPAND_COUNTRIES -> MetaAdsCommandType.CLONE_WINNER_TO_COUNTRY;
            case ROTATE_CREATIVE -> MetaAdsCommandType.ROTATE_CREATIVE;
            case PAUSE_AD -> MetaAdsCommandType.PAUSE_AD;
            case ALERT, KEEP -> throw new IllegalStateException("Recommendation action cannot be applied to Meta: " + recommendation.getAction());
        };
        var budget = effectiveBudget(recommendation, request);
        return new MetaAdsCommand(
                "recommendation-" + recommendation.getId(),
                recommendation.getOwnerUserId(),
                idempotencyKey,
                recommendation.getMetaAccountId(),
                type,
                hasText(request.campaignName()) ? request.campaignName() : "Recommendation " + recommendation.getId(),
                dev.aidropshipping.metaadsexchange.automation.domain.CampaignPreset.SALES,
                recommendation.getMetaAdsetId(),
                recommendation.getMetaAdId(),
                budget.target(),
                request.creativeId(),
                effectiveCountryCodes(recommendation, request),
                recommendation.getMetaCampaignId(),
                budget.current()
        );
    }

    private boolean hasUnhealthyCohort(String ownerUserId, UUID accountId, MarketingQualitySnapshotEntity snapshot) {
        return cohortRepository.findAllMatchingQualityScope(
                        ownerUserId,
                        accountId,
                        snapshot.getMetaCampaignId(),
                        snapshot.getMetaAdsetId(),
                        snapshot.getCountryCode(),
                        snapshot.getProductId(),
                        snapshot.getBrandId()
                )
                .stream()
                .anyMatch(cohort -> cohort.isUnhealthy());
    }

    private RuleThresholds effectiveThresholds(
            AutomationEvaluateRequest request,
            List<AutomationPolicyEntity> activePolicies,
            String adAccountId,
            MarketingQualitySnapshotEntity snapshot
    ) {
        if (request.thresholds() != null) {
            return request.thresholds();
        }
        return findMatchingPolicy(activePolicies, adAccountId, snapshot)
                .map(AutomationPolicyEntity::toThresholds)
                .orElseGet(RuleThresholds::defaults);
    }

    private Optional<AutomationPolicyEntity> findMatchingPolicy(
            List<AutomationPolicyEntity> activePolicies,
            String adAccountId,
            MarketingQualitySnapshotEntity snapshot
    ) {
        return findPolicy(activePolicies, AutomationPolicyScope.CAMPAIGN, snapshot.getMetaCampaignId())
                .or(() -> findPolicy(activePolicies, AutomationPolicyScope.PRODUCT, snapshot.getProductId()))
                .or(() -> findPolicy(activePolicies, AutomationPolicyScope.BRAND, snapshot.getBrandId()))
                .or(() -> findPolicy(activePolicies, AutomationPolicyScope.CAMPAIGN_TYPE,
                        campaignType(adAccountId, snapshot.getMetaCampaignId())))
                .or(() -> findPolicy(activePolicies, AutomationPolicyScope.GLOBAL_ACCOUNT, null));
    }

    private Optional<AutomationPolicyEntity> findPolicy(
            List<AutomationPolicyEntity> activePolicies,
            AutomationPolicyScope scope,
            String scopeValue
    ) {
        return activePolicies.stream()
                .filter(policy -> policy.matchesScope(scope, scopeValue))
                .findFirst();
    }

    private String campaignType(String adAccountId, String metaCampaignId) {
        if (!hasText(adAccountId) || !hasText(metaCampaignId)) {
            return null;
        }
        return campaignRepository.findByAdAccountIdAndMetaCampaignId(adAccountId, metaCampaignId)
                .map(campaign -> campaign.getCampaignType() != null ? campaign.getCampaignType().name() : null)
                .orElse(null);
    }

    private static boolean matches(AutomationEvaluateRequest request, MarketingQualitySnapshotEntity snapshot) {
        return matches(request.metaCampaignId(), snapshot.getMetaCampaignId())
                && matches(request.metaAdsetId(), snapshot.getMetaAdsetId())
                && matches(request.metaAdId(), snapshot.getMetaAdId());
    }

    private static boolean hasExpansionCountries(AutomationEvaluateRequest request) {
        return request.expansionCountryCodes() != null
                && request.expansionCountryCodes().stream().anyMatch(AutomationRecommendationService::hasText);
    }

    private static void validateExpansionCountryCodes(AutomationEvaluateRequest request) {
        if (hasExpansionCountries(request)) {
            normalizedCountryCodes(request.expansionCountryCodes());
        }
    }

    private BudgetDecision effectiveBudget(AutomationRecommendationEntity recommendation, AutomationApproveRequest request) {
        if (recommendation.getAction() != RuleAction.CUT_BUDGET && recommendation.getAction() != RuleAction.SCALE_WINNER
                && recommendation.getAction() != RuleAction.INCREASE_BUDGET)
            return new BudgetDecision(request.dailyBudget(),null);
        long current = managementService.currentDailyBudget(recommendation.getMetaAccountId(), recommendation.getOwnerUserId(),
                recommendation.getMetaAdsetId(), recommendation.getMetaCampaignId());
        if (current <= 0) throw new IllegalArgumentException("Current Meta daily budget is unavailable");
        Long target = request.dailyBudget();
        if (target == null) {
            if (recommendation.getMultiplier() == null) throw new IllegalArgumentException("Budget multiplier is missing");
            target = java.math.BigDecimal.valueOf(current).multiply(recommendation.getMultiplier())
                    .setScale(0,RoundingMode.HALF_UP).longValueExact();
        }
        if (target <= 0 || (recommendation.getAction() == RuleAction.CUT_BUDGET ? target > current : target < current))
            throw new IllegalArgumentException("Requested budget does not match the recommended direction");
        return new BudgetDecision(target,current);
    }
    private record BudgetDecision(Long target, Long current) {}

    private static List<String> effectiveCountryCodes(AutomationRecommendationEntity recommendation, AutomationApproveRequest request) {
        if (request.countryCodes() != null && request.countryCodes().stream().anyMatch(AutomationRecommendationService::hasText)) {
            return normalizedCountryCodes(request.countryCodes());
        }
        return normalizedCountryCodes(recommendation.expansionCountryCodes());
    }

    private static void validateApprovalInputs(AutomationRecommendationEntity recommendation, AutomationApproveRequest request) {
        if (request.dailyBudget() != null && request.dailyBudget() <= 0) {
            throw new IllegalArgumentException("dailyBudget must be greater than zero");
        }
        if ((recommendation.getAction() == RuleAction.ROTATE_CREATIVE
                || (recommendation.getAction() == RuleAction.EXPAND_COUNTRIES && !hasText(recommendation.getMetaCampaignId())))
                && !hasText(request.creativeId())) {
            throw new IllegalArgumentException("creativeId is required for " + recommendation.getAction());
        }
        if (recommendation.getAction() == RuleAction.EXPAND_COUNTRIES
                && effectiveCountryCodes(recommendation, request).isEmpty()) {
            throw new IllegalArgumentException("countryCodes are required for EXPAND_COUNTRIES");
        }
    }

    private static List<String> normalizedCountryCodes(List<String> countryCodes) {
        if (countryCodes == null) {
            return List.of();
        }
        return countryCodes.stream()
                .filter(AutomationRecommendationService::hasText)
                .map(AutomationRecommendationService::normalizeCountryCode)
                .distinct()
                .toList();
    }

    private static String normalizeCountryCode(String country) {
        String normalizedCountry = country.trim().toUpperCase(Locale.ROOT);
        if (!normalizedCountry.matches("[A-Z]{2}")) {
            throw new IllegalArgumentException("countryCode must be an ISO 3166-1 alpha-2 code");
        }
        return normalizedCountry;
    }

    private static DateRange resolveDateRange(LocalDate dateFrom, LocalDate dateTo, LocalDate today) {
        LocalDate to = dateTo != null ? dateTo : today;
        LocalDate from = dateFrom != null ? dateFrom : to.minusDays(7);
        if (from.isAfter(to)) {
            throw new IllegalArgumentException("dateFrom must be before or equal to dateTo");
        }
        return new DateRange(from, to);
    }

    private record DateRange(LocalDate from, LocalDate to) {
    }

    private static String expansionCountryCodesCsv(AutomationEvaluateRequest request) {
        if (!hasExpansionCountries(request)) {
            return null;
        }
        return String.join(",", request.expansionCountryCodes().stream()
                .filter(AutomationRecommendationService::hasText)
                .map(AutomationRecommendationService::normalizeCountryCode)
                .distinct()
                .toList());
    }

    private static boolean matches(String expected, String actual) {
        return !hasText(expected) || expected.equals(actual);
    }

    private static AutomationSeverity severity(RuleAction action) {
        return switch (action) {
            case STOP_LOSS -> AutomationSeverity.CRITICAL;
            case PAUSE_AD_SET, PAUSE_AD, CUT_BUDGET, ALERT -> AutomationSeverity.HIGH;
            case SCALE_WINNER, INCREASE_BUDGET, EXPAND_COUNTRIES, ROTATE_CREATIVE -> AutomationSeverity.MEDIUM;
            case KEEP -> AutomationSeverity.LOW;
        };
    }

    private String toJson(Object value) {
        try {
            return objectMapper.writeValueAsString(value);
        } catch (JsonProcessingException exception) {
            throw new IllegalArgumentException("Cannot serialize automation context",exception);
        }
    }

    private static boolean hasText(String value) {
        return value != null && !value.isBlank();
    }

    private record RecommendationTarget(
            RuleAction action,
            AutomationSeverity severity,
            String module,
            String reason
    ) {
    }
}
