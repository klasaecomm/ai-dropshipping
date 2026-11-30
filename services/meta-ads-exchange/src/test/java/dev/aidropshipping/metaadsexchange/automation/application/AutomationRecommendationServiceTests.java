package dev.aidropshipping.metaadsexchange.automation.application;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.SimpleTransactionStatus;
import dev.aidropshipping.metaadsexchange.automation.domain.RuleAction;
import dev.aidropshipping.metaadsexchange.automation.domain.RuleThresholds;
import dev.aidropshipping.metaadsexchange.automation.persistence.AutomationActionExecutionRepository;
import dev.aidropshipping.metaadsexchange.automation.persistence.AutomationPolicyEntity;
import dev.aidropshipping.metaadsexchange.automation.persistence.AutomationPolicyRepository;
import dev.aidropshipping.metaadsexchange.automation.persistence.AutomationPolicyScope;
import dev.aidropshipping.metaadsexchange.automation.persistence.AutomationPolicyType;
import dev.aidropshipping.metaadsexchange.automation.persistence.AutomationRecommendationEntity;
import dev.aidropshipping.metaadsexchange.automation.persistence.AutomationRecommendationRepository;
import dev.aidropshipping.metaadsexchange.automation.persistence.AutomationRecommendationStatus;
import dev.aidropshipping.metaadsexchange.automation.persistence.MarketingCohortEntity;
import dev.aidropshipping.metaadsexchange.automation.persistence.MarketingCohortRepository;
import dev.aidropshipping.metaadsexchange.automation.persistence.MarketingQualitySnapshotEntity;
import dev.aidropshipping.metaadsexchange.automation.persistence.MarketingQualitySnapshotRepository;
import dev.aidropshipping.metaadsexchange.automation.persistence.AutomationActionExecutionEntity;
import dev.aidropshipping.metaadsexchange.meta.application.MetaAccountService;
import dev.aidropshipping.metaadsexchange.meta.application.MetaAdSetSummary;
import dev.aidropshipping.metaadsexchange.meta.application.MetaAdManagementResult;
import dev.aidropshipping.metaadsexchange.meta.application.MetaAdManagementService;
import dev.aidropshipping.metaadsexchange.meta.application.MetaAdsCommand;
import dev.aidropshipping.metaadsexchange.meta.application.MetaAdsCommandType;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAccountEntity;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAdSetEntity;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAdSetRepository;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaCampaignRepository;
import dev.aidropshipping.metaadsexchange.web.dto.AutomationEvaluateRequest;
import dev.aidropshipping.metaadsexchange.web.dto.AutomationApproveRequest;

import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import dev.aidropshipping.metaadsexchange.web.dto.AutomationSubmitRecommendationRequest;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaCampaignEntity;
import dev.aidropshipping.metaadsexchange.meta.application.MetaCampaignSummary;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class AutomationRecommendationServiceTests {

    private static final UUID ACCOUNT_ID = UUID.fromString("27412a67-648b-4aaa-b12d-53d5a195810d");

    private final MetaAccountService accountService = mock(MetaAccountService.class);
    private final MarketingQualitySnapshotRepository snapshotRepository = mock(MarketingQualitySnapshotRepository.class);
    private final MarketingCohortRepository cohortRepository = mock(MarketingCohortRepository.class);
    private final AutomationPolicyRepository policyRepository = mock(AutomationPolicyRepository.class);
    private final AutomationRecommendationRepository recommendationRepository = mock(AutomationRecommendationRepository.class);
    private final AutomationActionExecutionRepository executionRepository = mock(AutomationActionExecutionRepository.class);
    private final MetaAdManagementService managementService = mock(MetaAdManagementService.class);
    private final MetaAdSetRepository adSetRepository = mock(MetaAdSetRepository.class);
    private final MetaCampaignRepository campaignRepository = mock(MetaCampaignRepository.class);
    private final AlertService alertService = mock(AlertService.class);
    private final PlatformTransactionManager transactionManager = mock(PlatformTransactionManager.class);
    private final java.util.Map<UUID, AutomationActionExecutionEntity> savedExecutions = new java.util.HashMap<>();
    private final AutomationRecommendationService service = new AutomationRecommendationService(
            accountService,
            new PerformanceRuleEngine(),
            mock(MarketingQualityService.class),
            mock(QualityDecisionPreflight.class),
            snapshotRepository,
            cohortRepository,
            policyRepository,
            recommendationRepository,
            executionRepository,
            managementService,
            adSetRepository,
            campaignRepository,
            alertService,
            new ObjectMapper().findAndRegisterModules(),
            transactionManager
    );

    @BeforeEach
    void setUp() {
        when(transactionManager.getTransaction(any())).thenReturn(new SimpleTransactionStatus());
        when(executionRepository.save(any())).thenAnswer(invocation -> {
            AutomationActionExecutionEntity execution = invocation.getArgument(0);
            savedExecutions.put(execution.getId(), execution);
            return execution;
        });
        when(executionRepository.findById(any())).thenAnswer(invocation -> Optional.ofNullable(savedExecutions.get(invocation.getArgument(0))));
        when(accountService.get(ACCOUNT_ID, "user-1")).thenReturn(account());
        when(accountService.getForLaunchExecution(ACCOUNT_ID, "user-1")).thenReturn(account());
        when(managementService.currentDailyBudget(any(), any(), any(), any())).thenReturn(5000L);
    }

    @Test
    void createsCountryExpansionRecommendationForHealthyWinnerWhenExpansionCountriesAreProvided() {
        LocalDate today = LocalDate.of(2026, 6, 20);
        MarketingQualitySnapshotEntity snapshot = healthyWinner(today);
        when(policyRepository.findFirstByOwnerUserIdAndMetaAccountIdAndEnabledTrueOrderByCreatedAtDesc("user-1", ACCOUNT_ID))
                .thenReturn(Optional.empty());
        when(snapshotRepository.findAllByOwnerUserIdAndMetaAccountIdAndSnapshotDateBetweenOrderBySnapshotDateDesc(
                "user-1",
                ACCOUNT_ID,
                today.minusDays(7),
                today
        )).thenReturn(List.of(snapshot));
        when(snapshotRepository.findFirstByOwnerUserIdAndMetaAccountIdAndMetaCampaignIdAndMetaAdsetIdAndMetaAdIdAndCountryCodeAndProductIdAndBrandIdAndSnapshotDateBeforeOrderBySnapshotDateDesc(
                "user-1",
                ACCOUNT_ID,
                "campaign-1",
                "adset-1",
                "ad-1",
                snapshot.getCountryCode(),snapshot.getProductId(),snapshot.getBrandId(),
                today
        )).thenReturn(Optional.empty());
        when(cohortRepository.findAllByOwnerUserIdAndMetaAccountIdAndMetaCampaignIdAndMetaAdsetIdOrderByCohortDateDesc(
                "user-1",
                ACCOUNT_ID,
                "campaign-1",
                "adset-1"
        )).thenReturn(List.of());
        whenNoPendingRecommendationExists();
        when(recommendationRepository.save(any(AutomationRecommendationEntity.class)))
                .thenAnswer(invocation -> invocation.getArgument(0));

        List<AutomationRecommendationEntity> recommendations = service.evaluate(
                ACCOUNT_ID,
                "user-1",
                new AutomationEvaluateRequest(
                        today.minusDays(7),
                        today,
                        null,
                        null,
                        null,
                        List.of("DE", "CZ"),
                        null,
                        null
                )
        );

        assertThat(recommendations)
                .extracting(AutomationRecommendationEntity::getAction)
                .contains(RuleAction.SCALE_WINNER, RuleAction.EXPAND_COUNTRIES);
        assertThat(recommendations)
                .filteredOn(recommendation -> recommendation.getAction() == RuleAction.EXPAND_COUNTRIES)
                .singleElement()
                .satisfies(recommendation -> assertThat(recommendation.expansionCountryCodes()).containsExactly("DE", "CZ"));
    }

    @Test
    void evaluateRejectsInvalidExpansionCountryCodeBeforeCreatingRecommendation() {
        LocalDate today = LocalDate.of(2026, 6, 20);
        MarketingQualitySnapshotEntity snapshot = healthyWinner(today);
        setupEvaluateSnapshot(today, snapshot, Optional.empty());

        assertThatThrownBy(() -> service.evaluate(
                ACCOUNT_ID,
                "user-1",
                new AutomationEvaluateRequest(
                        today.minusDays(7),
                        today,
                        null,
                        null,
                        null,
                        List.of("Germany"),
                        null,
                        null
                )
        ))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("countryCode must be an ISO 3166-1 alpha-2 code");

        verify(recommendationRepository, never()).save(any(AutomationRecommendationEntity.class));
        verify(alertService, never()).recommendationCreated(any());
    }

    @Test
    void evaluateWithMissingRequestUsesDefaultDateRangeInsteadOfThrowingNullPointerException() {
        when(policyRepository.findFirstByOwnerUserIdAndMetaAccountIdAndEnabledTrueOrderByCreatedAtDesc("user-1", ACCOUNT_ID))
                .thenReturn(Optional.empty());
        when(snapshotRepository.findAllByOwnerUserIdAndMetaAccountIdAndSnapshotDateBetweenOrderBySnapshotDateDesc(
                any(),
                any(),
                any(),
                any()
        )).thenReturn(List.of());

        assertThatThrownBy(() -> service.evaluate(ACCOUNT_ID, "user-1", null))
                .isInstanceOf(IllegalArgumentException.class).hasMessageContaining("No fresh verified quality data");
        verify(accountService).get(ACCOUNT_ID, "user-1");
        verify(snapshotRepository).findAllByOwnerUserIdAndMetaAccountIdAndSnapshotDateBetweenOrderBySnapshotDateDesc(
                any(),
                any(),
                any(),
                any()
        );
    }

    @Test
    void evaluateUsesMostSpecificProductPolicyBeforeGlobalPolicy() {
        LocalDate today = LocalDate.of(2026, 6, 20);
        MarketingQualitySnapshotEntity snapshot = healthyWinner(today, "product-1", null);
        setupEvaluateSnapshot(today, snapshot, Optional.empty());
        when(policyRepository.findAllByOwnerUserIdAndMetaAccountIdAndEnabledTrueAndDeletedAtIsNullOrderByUpdatedAtDesc(
                "user-1",
                ACCOUNT_ID
        )).thenReturn(List.of(
                policy(AutomationPolicyScope.GLOBAL_ACCOUNT, null, BigDecimal.valueOf(10)),
                policy(AutomationPolicyScope.PRODUCT, "product-1", BigDecimal.valueOf(3))
        ));

        List<AutomationRecommendationEntity> recommendations = service.evaluate(
                ACCOUNT_ID,
                "user-1",
                evaluateRequest(today)
        );

        assertThat(recommendations)
                .extracting(AutomationRecommendationEntity::getAction)
                .contains(RuleAction.SCALE_WINNER);
    }

    @Test
    void evaluateUsesCampaignPolicyBeforeProductPolicyForSameSnapshot() {
        LocalDate today = LocalDate.of(2026, 6, 20);
        MarketingQualitySnapshotEntity snapshot = healthyWinner(today, "product-1", null);
        setupEvaluateSnapshot(today, snapshot, Optional.empty());
        when(policyRepository.findAllByOwnerUserIdAndMetaAccountIdAndEnabledTrueAndDeletedAtIsNullOrderByUpdatedAtDesc(
                "user-1",
                ACCOUNT_ID
        )).thenReturn(List.of(
                policy(AutomationPolicyScope.PRODUCT, "product-1", BigDecimal.valueOf(3)),
                policy(AutomationPolicyScope.CAMPAIGN, "campaign-1", BigDecimal.valueOf(4))
        ));

        List<AutomationRecommendationEntity> recommendations = service.evaluate(
                ACCOUNT_ID,
                "user-1",
                evaluateRequest(today)
        );

        assertThat(recommendations)
                .extracting(AutomationRecommendationEntity::getAction)
                .doesNotContain(RuleAction.SCALE_WINNER);
        verify(recommendationRepository, never()).save(any(AutomationRecommendationEntity.class));
    }

    @Test
    void evaluateReturnsExistingPendingRecommendationInsteadOfCreatingDuplicateForSameSnapshotAndAction() {
        LocalDate today = LocalDate.of(2026, 6, 20);
        MarketingQualitySnapshotEntity snapshot = healthyWinner(today);
        AutomationRecommendationEntity existing = pendingRecommendation(snapshot, RuleAction.SCALE_WINNER);
        setupEvaluateSnapshot(today, snapshot, Optional.empty());
        when(recommendationRepository.findFirstByOwnerUserIdAndMetaAccountIdAndQualitySnapshotIdAndActionAndStatus(
                "user-1",
                ACCOUNT_ID,
                snapshot.getId(),
                RuleAction.SCALE_WINNER,
                AutomationRecommendationStatus.PENDING_APPROVAL
        )).thenReturn(Optional.of(existing));

        List<AutomationRecommendationEntity> recommendations = service.evaluate(
                ACCOUNT_ID,
                "user-1",
                evaluateRequest(today)
        );

        assertThat(recommendations).containsExactly(existing);
        verify(recommendationRepository, never()).save(any(AutomationRecommendationEntity.class));
        verify(alertService, never()).recommendationCreated(any());
    }

    @Test
    void evaluateDoesNotBlockScalingBecauseDifferentCountryCohortIsUnhealthy() {
        LocalDate today = LocalDate.of(2026, 6, 20);
        MarketingQualitySnapshotEntity snapshot = healthyWinner(today);
        setupEvaluateSnapshot(today, snapshot, Optional.empty());
        when(cohortRepository.findAllByOwnerUserIdAndMetaAccountIdAndMetaCampaignIdAndMetaAdsetIdOrderByCohortDateDesc(
                "user-1",
                ACCOUNT_ID,
                "campaign-1",
                "adset-1"
        )).thenReturn(List.of(unhealthyCohort(today.minusDays(3), "DE")));
        when(cohortRepository.findAllMatchingQualityScope(
                "user-1",
                ACCOUNT_ID,
                "campaign-1",
                "adset-1",
                "PL",
                null,
                null
        )).thenReturn(List.of());

        List<AutomationRecommendationEntity> recommendations = service.evaluate(
                ACCOUNT_ID,
                "user-1",
                evaluateRequest(today)
        );

        assertThat(recommendations)
                .extracting(AutomationRecommendationEntity::getAction)
                .contains(RuleAction.SCALE_WINNER)
                .doesNotContain(RuleAction.ALERT);
    }

    @Test
    void evaluateBlocksScalingWhenMatchingCountryCohortIsUnhealthy() {
        LocalDate today = LocalDate.of(2026, 6, 20);
        MarketingQualitySnapshotEntity snapshot = healthyWinner(today);
        setupEvaluateSnapshot(today, snapshot, Optional.empty());
        when(cohortRepository.findAllMatchingQualityScope(
                "user-1",
                ACCOUNT_ID,
                "campaign-1",
                "adset-1",
                "PL",
                null,
                null
        )).thenReturn(List.of(unhealthyCohort(today.minusDays(3), "PL")));

        List<AutomationRecommendationEntity> recommendations = service.evaluate(
                ACCOUNT_ID,
                "user-1",
                evaluateRequest(today)
        );

        assertThat(recommendations)
                .extracting(AutomationRecommendationEntity::getAction)
                .contains(RuleAction.ALERT)
                .doesNotContain(RuleAction.SCALE_WINNER);
        assertThat(recommendations)
                .singleElement()
                .satisfies(recommendation -> assertThat(recommendation.getReason()).contains("cohort quality is unhealthy"));
    }

    @Test
    void evaluateRejectsReversedDateRangeInsteadOfSilentlySkippingRecommendations() {
        assertThatThrownBy(() -> service.evaluate(
                ACCOUNT_ID,
                "user-1",
                new AutomationEvaluateRequest(
                        LocalDate.of(2026, 6, 21),
                        LocalDate.of(2026, 6, 20),
                        null,
                        null,
                        null,
                        List.of(),
                        null,
                        null
                )
        ))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("dateFrom must be before or equal to dateTo");

        verify(snapshotRepository, never())
                .findAllByOwnerUserIdAndMetaAccountIdAndSnapshotDateBetweenOrderBySnapshotDateDesc(
                        any(),
                        any(),
                        any(),
                        any()
                );
    }

    @Test
    void approveUsesCountryCodesStoredOnExpansionRecommendationWhenApproveRequestDoesNotRepeatThem() {
        AutomationRecommendationEntity recommendation = AutomationRecommendationEntity.create(
                AutomationRecommendationEntity.AutomationRecommendationCreation.builder()
                        .ownerUserId("user-1")
                        .metaAccountId(ACCOUNT_ID)
                        .action(RuleAction.EXPAND_COUNTRIES)
                        .severity(dev.aidropshipping.metaadsexchange.automation.persistence.AutomationSeverity.MEDIUM)
                        .moduleName("Country expansion")
                        .reason("Winner is healthy")
                        .metaCampaignId("campaign-1")
                        .metaAdsetId("adset-1")
                        .metaAdId("ad-1")
                        .expansionCountryCodes("DE,CZ")
                        .build()
        );
        prepareApproval(recommendation);
        when(recommendationRepository.findForApproval(
                recommendation.getId(),
                "user-1",
                ACCOUNT_ID
        )).thenReturn(Optional.of(recommendation));
        when(executionRepository.findByOwnerUserIdAndIdempotencyKey("user-1", "expand-1"))
                .thenReturn(Optional.empty());
        when(managementService.execute(any())).thenReturn(MetaAdManagementResult.completed("created", "campaign-2"));

        service.approve(ACCOUNT_ID, "user-1", recommendation.getId(),
                new AutomationApproveRequest("expand-1", null, null, null, "creative-1", null));

        ArgumentCaptor<MetaAdsCommand> command = ArgumentCaptor.captor();
        verify(managementService).execute(command.capture());
        assertThat(command.getValue().countryCodes()).containsExactly("DE", "CZ");
    }

    @Test
    void approveNormalizesCountryCodesFromRequestBeforeExecutingExpansion() {
        AutomationRecommendationEntity recommendation = expansionRecommendation(null);
        prepareApproval(recommendation);
        when(recommendationRepository.findForApproval(
                recommendation.getId(),
                "user-1",
                ACCOUNT_ID
        )).thenReturn(Optional.of(recommendation));
        when(executionRepository.findByOwnerUserIdAndIdempotencyKey("user-1", "expand-2"))
                .thenReturn(Optional.empty());
        when(managementService.execute(any())).thenReturn(MetaAdManagementResult.completed("created", "campaign-2"));

        service.approve(ACCOUNT_ID, "user-1", recommendation.getId(),
                new AutomationApproveRequest("expand-2", null, List.of(" de ", "", "DE", "cz"), null, "creative-1", null));

        ArgumentCaptor<MetaAdsCommand> command = ArgumentCaptor.captor();
        verify(managementService).execute(command.capture());
        assertThat(command.getValue().countryCodes()).containsExactly("DE", "CZ");
    }

    @Test
    void approveRejectsExpansionWithoutCountryCodesBeforeCreatingExecution() {
        AutomationRecommendationEntity recommendation = expansionRecommendation(null);
        prepareApproval(recommendation);
        when(recommendationRepository.findForApproval(
                recommendation.getId(),
                "user-1",
                ACCOUNT_ID
        )).thenReturn(Optional.of(recommendation));

        assertThatThrownBy(() -> service.approve(ACCOUNT_ID, "user-1", recommendation.getId(),
                new AutomationApproveRequest("expand-empty", null, List.of(" ", ""), null, "creative-1", null)))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("countryCodes are required");

        assertThat(recommendation.getStatus())
                .isEqualTo(dev.aidropshipping.metaadsexchange.automation.persistence.AutomationRecommendationStatus.PENDING_APPROVAL);
        verify(executionRepository, never()).save(any());
        verify(managementService, never()).execute(any());
    }

    @Test
    void approveRejectsInvalidExpansionCountryCodeBeforeCreatingExecution() {
        AutomationRecommendationEntity recommendation = expansionRecommendation(null);
        prepareApproval(recommendation);
        when(recommendationRepository.findForApproval(
                recommendation.getId(),
                "user-1",
                ACCOUNT_ID
        )).thenReturn(Optional.of(recommendation));

        assertThatThrownBy(() -> service.approve(ACCOUNT_ID, "user-1", recommendation.getId(),
                new AutomationApproveRequest("expand-invalid-country", null, List.of("Germany"), null, "creative-1", null)))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("countryCode must be an ISO 3166-1 alpha-2 code");

        assertThat(recommendation.getStatus())
                .isEqualTo(dev.aidropshipping.metaadsexchange.automation.persistence.AutomationRecommendationStatus.PENDING_APPROVAL);
        verify(executionRepository, never()).save(any());
        verify(managementService, never()).execute(any());
    }

    @Test
    void approveRejectsCreativeActionsWithoutCreativeIdBeforeCreatingExecution() {
        AutomationRecommendationEntity recommendation = expansionFallbackRecommendation("DE");
        prepareApproval(recommendation);
        when(recommendationRepository.findForApproval(
                recommendation.getId(),
                "user-1",
                ACCOUNT_ID
        )).thenReturn(Optional.of(recommendation));

        assertThatThrownBy(() -> service.approve(ACCOUNT_ID, "user-1", recommendation.getId(),
                new AutomationApproveRequest("expand-missing-creative", null, null, null, null, null)))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("creativeId is required");

        assertThat(recommendation.getStatus())
                .isEqualTo(dev.aidropshipping.metaadsexchange.automation.persistence.AutomationRecommendationStatus.PENDING_APPROVAL);
        verify(executionRepository, never()).save(any());
        verify(managementService, never()).execute(any());
    }

    @Test
    void approveRejectsNonPositiveDailyBudgetBeforeChangingRecommendationState() {
        AutomationRecommendationEntity recommendation = executableRecommendation("adset-1");
        prepareApproval(recommendation);
        when(recommendationRepository.findForApproval(
                recommendation.getId(),
                "user-1",
                ACCOUNT_ID
        )).thenReturn(Optional.of(recommendation));
        when(executionRepository.findByOwnerUserIdAndIdempotencyKey("user-1", "bad-budget"))
                .thenReturn(Optional.empty());

        assertThatThrownBy(() -> service.approve(ACCOUNT_ID, "user-1", recommendation.getId(),
                new AutomationApproveRequest("bad-budget", 0L, null, null, null, null)))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("dailyBudget must be greater than zero");

        assertThat(recommendation.getStatus())
                .isEqualTo(dev.aidropshipping.metaadsexchange.automation.persistence.AutomationRecommendationStatus.PENDING_APPROVAL);
        verify(executionRepository, never()).save(any());
        verify(managementService, never()).execute(any());
    }

    @Test
    void approveDerivesDailyBudgetFromLiveMetaBudgetInsteadOfStaleCache() {
        AutomationRecommendationEntity recommendation = AutomationRecommendationEntity.create(
                AutomationRecommendationEntity.AutomationRecommendationCreation.builder()
                        .ownerUserId("user-1")
                        .metaAccountId(ACCOUNT_ID)
                        .action(RuleAction.SCALE_WINNER)
                        .severity(dev.aidropshipping.metaadsexchange.automation.persistence.AutomationSeverity.MEDIUM)
                        .moduleName("Scaling rules")
                        .reason("Winner is healthy")
                        .multiplier(BigDecimal.valueOf(1.2))
                        .metaCampaignId("campaign-1")
                        .metaAdsetId("adset-1")
                        .build()
        );
        prepareApproval(recommendation);
        when(recommendationRepository.findForApproval(
                recommendation.getId(),
                "user-1",
                ACCOUNT_ID
        )).thenReturn(Optional.of(recommendation));
        when(executionRepository.findByOwnerUserIdAndIdempotencyKey("user-1", "scale-1"))
                .thenReturn(Optional.empty());
        when(accountService.get(ACCOUNT_ID, "user-1")).thenReturn(account());
        when(adSetRepository.findByAdAccountIdAndMetaAdSetId("act_123", "adset-1"))
                .thenReturn(Optional.of(adSet("adset-1", "90000")));
        when(managementService.execute(any())).thenReturn(MetaAdManagementResult.completed("updated", "adset-1"));

        service.approve(ACCOUNT_ID, "user-1", recommendation.getId(),
                new AutomationApproveRequest("scale-1", null, null, null, null, null));

        ArgumentCaptor<MetaAdsCommand> command = ArgumentCaptor.captor();
        verify(managementService).execute(command.capture());
        assertThat(command.getValue().dailyBudget()).isEqualTo(6000L);
        assertThat(command.getValue().expectedDailyBudget()).isEqualTo(5000L);
    }

    @Test
    void approveCutBudgetRecommendationSendsCutBudgetCommandWithRequestedBudget() {
        AutomationRecommendationEntity recommendation = executableRecommendation(RuleAction.CUT_BUDGET, "adset-1");
        prepareApproval(recommendation);
        when(recommendationRepository.findForApproval(
                recommendation.getId(),
                "user-1",
                ACCOUNT_ID
        )).thenReturn(Optional.of(recommendation));
        when(executionRepository.findByOwnerUserIdAndIdempotencyKey("user-1", "cut-budget-1"))
                .thenReturn(Optional.empty());
        when(managementService.execute(any())).thenReturn(MetaAdManagementResult.completed("updated", "adset-1"));

        AutomationActionExecutionEntity execution = service.approve(
                ACCOUNT_ID,
                "user-1",
                recommendation.getId(),
                new AutomationApproveRequest("cut-budget-1", 3000L, null, null, null, null)
        );

        ArgumentCaptor<MetaAdsCommand> command = ArgumentCaptor.captor();
        verify(managementService).execute(command.capture());
        assertThat(command.getValue().type()).isEqualTo(MetaAdsCommandType.CUT_ADSET_DAILY_BUDGET);
        assertThat(command.getValue().adSetId()).isEqualTo("adset-1");
        assertThat(command.getValue().dailyBudget()).isEqualTo(3000L);
        assertThat(execution.getStatus())
                .isEqualTo(dev.aidropshipping.metaadsexchange.automation.persistence.AutomationActionExecutionStatus.COMPLETED);
    }

    @Test
    void approvePauseRecommendationSendsPauseAdSetCommand() {
        AutomationRecommendationEntity recommendation = executableRecommendation(RuleAction.PAUSE_AD_SET, "adset-1");
        prepareApproval(recommendation);
        when(recommendationRepository.findForApproval(
                recommendation.getId(),
                "user-1",
                ACCOUNT_ID
        )).thenReturn(Optional.of(recommendation));
        when(executionRepository.findByOwnerUserIdAndIdempotencyKey("user-1", "pause-1"))
                .thenReturn(Optional.empty());
        when(managementService.execute(any())).thenReturn(MetaAdManagementResult.completed("paused", "adset-1"));

        service.approve(
                ACCOUNT_ID,
                "user-1",
                recommendation.getId(),
                new AutomationApproveRequest("pause-1", null, null, null, null, null)
        );

        ArgumentCaptor<MetaAdsCommand> command = ArgumentCaptor.captor();
        verify(managementService).execute(command.capture());
        assertThat(command.getValue().type()).isEqualTo(MetaAdsCommandType.PAUSE_ADSET);
        assertThat(command.getValue().adSetId()).isEqualTo("adset-1");
        assertThat(command.getValue().dailyBudget()).isNull();
    }

    @Test
    void approveRejectsAlertRecommendationsBeforeCreatingExecution() {
        AutomationRecommendationEntity recommendation = AutomationRecommendationEntity.create(
                AutomationRecommendationEntity.AutomationRecommendationCreation.builder()
                        .ownerUserId("user-1")
                        .metaAccountId(ACCOUNT_ID)
                        .action(RuleAction.ALERT)
                        .severity(dev.aidropshipping.metaadsexchange.automation.persistence.AutomationSeverity.HIGH)
                        .moduleName("Spend guard")
                        .reason("Campaign-level alert")
                        .build()
        );
        prepareApproval(recommendation);
        when(recommendationRepository.findForApproval(
                recommendation.getId(),
                "user-1",
                ACCOUNT_ID
        )).thenReturn(Optional.of(recommendation));

        assertThatThrownBy(() -> service.approve(ACCOUNT_ID, "user-1", recommendation.getId(),
                new AutomationApproveRequest("alert-1", null, null, null, null, null)))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("cannot be approved");

        assertThat(recommendation.getStatus())
                .isEqualTo(dev.aidropshipping.metaadsexchange.automation.persistence.AutomationRecommendationStatus.PENDING_APPROVAL);
        verify(executionRepository, never()).save(any());
        verify(managementService, never()).execute(any());
    }

    @Test
    void approveRejectsIdempotencyKeyAlreadyUsedByAnotherRecommendation() {
        AutomationRecommendationEntity first = executableRecommendation("adset-1");
        AutomationRecommendationEntity second = executableRecommendation("adset-2");
        AutomationActionExecutionEntity existing = AutomationActionExecutionEntity.start(first, "same-key", "{}");
        existing.complete("adset-1");
        when(recommendationRepository.findForApproval(
                second.getId(),
                "user-1",
                ACCOUNT_ID
        )).thenReturn(Optional.of(second));
        when(executionRepository.findByOwnerUserIdAndIdempotencyKey("user-1", "same-key"))
                .thenReturn(Optional.of(existing));

        assertThatThrownBy(() -> service.approve(ACCOUNT_ID, "user-1", second.getId(),
                new AutomationApproveRequest("same-key", null, null, null, null, null)))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("already used by another recommendation");

        assertThat(second.getStatus())
                .isEqualTo(dev.aidropshipping.metaadsexchange.automation.persistence.AutomationRecommendationStatus.PENDING_APPROVAL);
        verify(managementService, never()).execute(any());
    }

    @Test
    void approveMarksExpiredRecommendationAndDoesNotCreateExecution() {
        AutomationRecommendationEntity recommendation = AutomationRecommendationEntity.create(
                AutomationRecommendationEntity.AutomationRecommendationCreation.builder()
                        .ownerUserId("user-1")
                        .metaAccountId(ACCOUNT_ID)
                        .action(RuleAction.PAUSE_AD_SET)
                        .severity(dev.aidropshipping.metaadsexchange.automation.persistence.AutomationSeverity.HIGH)
                        .moduleName("Kill rules")
                        .reason("Expired recommendation")
                        .metaCampaignId("campaign-1")
                        .metaAdsetId("adset-1")
                        .expiresAt(Instant.now().minusSeconds(60))
                        .build()
        );
        prepareApproval(recommendation);
        when(recommendationRepository.findForApproval(
                recommendation.getId(),
                "user-1",
                ACCOUNT_ID
        )).thenReturn(Optional.of(recommendation));
        when(executionRepository.findByOwnerUserIdAndIdempotencyKey("user-1", "expired-1"))
                .thenReturn(Optional.empty());

        assertThatThrownBy(() -> service.approve(ACCOUNT_ID, "user-1", recommendation.getId(),
                new AutomationApproveRequest("expired-1", null, null, null, null, null)))
                .isInstanceOf(AutomationRecommendationExpiredException.class)
                .hasMessageContaining("Recommendation expired");

        assertThat(recommendation.getStatus()).isEqualTo(AutomationRecommendationStatus.EXPIRED);
        verify(recommendationRepository).save(recommendation);
        verify(executionRepository, never()).save(any());
        verify(managementService, never()).execute(any());
    }

    @Test
    void approveStoresUncertainExecutionWhenManagementServiceThrowsUnexpectedException() {
        AutomationRecommendationEntity recommendation = executableRecommendation("adset-1");
        prepareApproval(recommendation);
        when(recommendationRepository.findForApproval(
                recommendation.getId(),
                "user-1",
                ACCOUNT_ID
        )).thenReturn(Optional.of(recommendation));
        when(executionRepository.findByOwnerUserIdAndIdempotencyKey("user-1", "pause-throws"))
                .thenReturn(Optional.empty());
        when(managementService.execute(any())).thenThrow(new IllegalStateException("Meta account is not usable"));

        AutomationActionExecutionEntity execution = service.approve(
                ACCOUNT_ID,
                "user-1",
                recommendation.getId(),
                new AutomationApproveRequest("pause-throws", null, null, null, null, null)
        );

        assertThat(execution.getStatus())
                .isEqualTo(dev.aidropshipping.metaadsexchange.automation.persistence.AutomationActionExecutionStatus.UNCERTAIN);
        assertThat(execution.getLastError()).contains("Meta nie potwierdziła wyniku operacji");
        assertThat(recommendation.getStatus()).isEqualTo(AutomationRecommendationStatus.UNCERTAIN);
        assertThat(recommendation.getLastError()).contains("Meta nie potwierdziła wyniku operacji");
        verify(alertService).executionFailed(recommendation, execution);
    }

    @Test
    void approveReturnsExistingExecutionForSameRecommendationAndIdempotencyKeyWithoutRepeatingMetaEffect() {
        AutomationRecommendationEntity recommendation = executableRecommendation("adset-1");
        AutomationActionExecutionEntity existing = AutomationActionExecutionEntity.start(recommendation, "same-key", "{}");
        existing.complete("adset-1");
        prepareApproval(recommendation);
        when(recommendationRepository.findForApproval(
                recommendation.getId(),
                "user-1",
                ACCOUNT_ID
        )).thenReturn(Optional.of(recommendation));
        when(executionRepository.findByOwnerUserIdAndIdempotencyKey("user-1", "same-key"))
                .thenReturn(Optional.of(existing));

        AutomationActionExecutionEntity returned = service.approve(ACCOUNT_ID, "user-1", recommendation.getId(),
                new AutomationApproveRequest("same-key", null, null, null, null, null));

        assertThat(returned).isSameAs(existing);
        verify(managementService, never()).execute(any());
        verify(executionRepository, never()).save(any());
    }

    @Test
    void convertsAdSetWriteRecommendationToAlertWhenSnapshotHasNoAdSetTarget() {
        LocalDate today = LocalDate.of(2026, 6, 20);
        MarketingQualitySnapshotEntity snapshot = campaignLevelStopLoss(today);
        setupEvaluateSnapshot(today, snapshot, Optional.empty());

        List<AutomationRecommendationEntity> recommendations = service.evaluate(
                ACCOUNT_ID,
                "user-1",
                evaluateRequest(today)
        );

        assertThat(recommendations)
                .extracting(AutomationRecommendationEntity::getAction)
                .contains(RuleAction.ALERT)
                .doesNotContain(RuleAction.PAUSE_AD_SET, RuleAction.STOP_LOSS);
        assertThat(recommendations)
                .filteredOn(recommendation -> recommendation.getAction() == RuleAction.ALERT)
                .first()
                .satisfies(recommendation -> assertThat(recommendation.getReason()).contains("no metaAdsetId"));
    }

    @Test
    void convertsCreativeRotationRecommendationToAlertWhenSnapshotHasNoAdTarget() {
        LocalDate today = LocalDate.of(2026, 6, 20);
        MarketingQualitySnapshotEntity previous = adSetLevelFatigue(today.minusDays(1), 100, 5_000);
        MarketingQualitySnapshotEntity current = adSetLevelFatigue(today, 50, 5_000);
        setupEvaluateSnapshot(today, current, Optional.of(previous));

        List<AutomationRecommendationEntity> recommendations = service.evaluate(
                ACCOUNT_ID,
                "user-1",
                evaluateRequest(today)
        );

        assertThat(recommendations)
                .extracting(AutomationRecommendationEntity::getAction)
                .contains(RuleAction.ALERT)
                .doesNotContain(RuleAction.ROTATE_CREATIVE);
        assertThat(recommendations)
                .filteredOn(recommendation -> recommendation.getAction() == RuleAction.ALERT)
                .first()
                .satisfies(recommendation -> assertThat(recommendation.getReason()).contains("no metaAdId"));
    }

    private static dev.aidropshipping.metaadsexchange.automation.domain.QualityEvidence evidence(String refund,String net,String cost) {
        return new dev.aidropshipping.metaadsexchange.automation.domain.QualityEvidence(2,"STRIPE_UTM_LEDGER","PLN","Europe/Warsaw",Instant.now(),true,true,
                new BigDecimal(refund),BigDecimal.ZERO,BigDecimal.ZERO,new BigDecimal(net),new BigDecimal(cost),0L,0L,0L,0L,7);
    }
    private static String thresholdJson() {
        try { return new ObjectMapper().writeValueAsString(RuleThresholds.defaults()); }
        catch (Exception e) { throw new AssertionError(e); }
    }
    // Command-dispatch tests use a verified fixture; validation of evidence is tested separately.
    private AutomationRecommendationEntity prepareApproval(AutomationRecommendationEntity recommendation) {
        boolean pause = recommendation.getAction()==RuleAction.PAUSE_AD_SET || recommendation.getAction()==RuleAction.STOP_LOSS;
        boolean cut = recommendation.getAction()==RuleAction.CUT_BUDGET;
        var snapshot = MarketingQualitySnapshotEntity.create(MarketingQualitySnapshotEntity.MarketingQualitySnapshotCreation.builder()
                .ownerUserId("user-1").metaAccountId(ACCOUNT_ID).snapshotDate(LocalDate.now()).metaCampaignId(recommendation.getMetaCampaignId())
                .metaAdsetId(recommendation.getMetaAdsetId()).metaAdId(recommendation.getMetaAdId()).countryCode(recommendation.getCountryCode())
                .productId(recommendation.getProductId()).brandId(recommendation.getBrandId())
                .spend(BigDecimal.valueOf(pause?350:100)).totalRevenue(BigDecimal.valueOf(pause?0:500)).attributedRevenue(BigDecimal.valueOf(pause?0:500))
                .purchases(pause?0L:cut?1L:20L).clicks(200L).impressions(10000L).qualityEvidence(pause?evidence("0","0","0"):evidence("0","480","200")).build());
        org.springframework.test.util.ReflectionTestUtils.setField(recommendation,"qualitySnapshotId",snapshot.getId());
        org.springframework.test.util.ReflectionTestUtils.setField(recommendation,"qualitySnapshotRevision",snapshot.getRevision());
        org.springframework.test.util.ReflectionTestUtils.setField(recommendation,"evaluationThresholdsJson",thresholdJson());
        when(snapshotRepository.findForDecision(snapshot.getId(),"user-1",ACCOUNT_ID)).thenReturn(Optional.of(snapshot));
        when(snapshotRepository.findFirstByOwnerUserIdAndMetaAccountIdAndMetaCampaignIdAndMetaAdsetIdAndMetaAdIdAndCountryCodeAndProductIdAndBrandIdOrderBySnapshotDateDesc(
                "user-1",ACCOUNT_ID,snapshot.getMetaCampaignId(),snapshot.getMetaAdsetId(),snapshot.getMetaAdId(),snapshot.getCountryCode(),snapshot.getProductId(),snapshot.getBrandId()))
                .thenReturn(Optional.of(snapshot));
        return recommendation;
    }

    private static MarketingQualitySnapshotEntity healthyWinner(LocalDate date) {
        return healthyWinner(date, null, null);
    }

    private static MarketingQualitySnapshotEntity healthyWinner(LocalDate date, String productId, String brandId) {
        return MarketingQualitySnapshotEntity.create(
                MarketingQualitySnapshotEntity.MarketingQualitySnapshotCreation.builder()
                        .ownerUserId("user-1")
                        .metaAccountId(ACCOUNT_ID)
                        .snapshotDate(date)
                        .metaCampaignId("campaign-1")
                        .metaAdsetId("adset-1")
                        .metaAdId("ad-1")
                        .countryCode("PL")
                        .spend(BigDecimal.valueOf(100))
                        .attributedRevenue(BigDecimal.valueOf(350))
                        .totalRevenue(BigDecimal.valueOf(500))
                        .qualityEvidence(evidence("7","489","250"))
                        .grossMarginRate(BigDecimal.valueOf(0.5))
                        .refundRate(BigDecimal.valueOf(0.02))
                        .chargebackRate(BigDecimal.valueOf(0.002))
                        .purchases(20L)
                        .clicks(200L)
                        .impressions(10_000L)
                        .supportTickets(0L)
                        .deliveryComplaints(0L)
                        .cashConversionCycleDays(7)
                        .productId(productId)
                        .brandId(brandId)
                        .build()
        );
    }

    private static AutomationPolicyEntity policy(
            AutomationPolicyScope scope,
            String scopeValue,
            BigDecimal scaleRoas
    ) {
        return AutomationPolicyEntity.create(new AutomationPolicyEntity.AutomationPolicyCreation(
                "user-1",
                ACCOUNT_ID,
                "Policy " + scope,
                null,
                AutomationPolicyType.CUSTOM,
                scope,
                scopeValue,
                true,
                new RuleThresholds(
                        null,
                        null,
                        null,
                        null,
                        null,
                        null,
                        null,
                        null,
                        scaleRoas,
                        null,
                        null,
                        null,
                        null,
                        null
                )
        ));
    }

    private static MarketingCohortEntity unhealthyCohort(LocalDate date, String countryCode) {
        return MarketingCohortEntity.create(
                MarketingCohortEntity.MarketingCohortCreation.builder()
                        .ownerUserId("user-1")
                        .metaAccountId(ACCOUNT_ID)
                        .cohortDate(date)
                        .metaCampaignId("campaign-1")
                        .metaAdsetId("adset-1")
                        .countryCode(countryCode)
                        .daysSincePurchase(7)
                        .orders(10L)
                        .repeatOrders(0L)
                        .refundedOrders(2L)
                        .chargebackOrders(0L)
                        .supportTickets(0L)
                        .deliveryComplaints(0L)
                        .revenue(BigDecimal.valueOf(100))
                        .grossMargin(BigDecimal.valueOf(50))
                        .build()
        );
    }

    private static AutomationRecommendationEntity executableRecommendation(String adSetId) {
        return executableRecommendation(RuleAction.PAUSE_AD_SET, adSetId);
    }

    private static AutomationRecommendationEntity executableRecommendation(RuleAction action, String adSetId) {
        return AutomationRecommendationEntity.create(
                AutomationRecommendationEntity.AutomationRecommendationCreation.builder()
                        .ownerUserId("user-1")
                        .metaAccountId(ACCOUNT_ID)
                        .action(action)
                        .severity(dev.aidropshipping.metaadsexchange.automation.persistence.AutomationSeverity.HIGH)
                        .moduleName("Kill rules")
                        .reason("Bad CPA")
                        .metaCampaignId("campaign-1")
                        .metaAdsetId(adSetId)
                        .build()
        );
    }

    private static AutomationRecommendationEntity expansionRecommendation(String countryCodes) {
        return AutomationRecommendationEntity.create(
                AutomationRecommendationEntity.AutomationRecommendationCreation.builder()
                        .ownerUserId("user-1")
                        .metaAccountId(ACCOUNT_ID)
                        .action(RuleAction.EXPAND_COUNTRIES)
                        .severity(dev.aidropshipping.metaadsexchange.automation.persistence.AutomationSeverity.MEDIUM)
                        .moduleName("Country expansion")
                        .reason("Winner is healthy")
                        .metaCampaignId("campaign-1")
                        .metaAdsetId("adset-1")
                        .metaAdId("ad-1")
                        .expansionCountryCodes(countryCodes)
                        .build()
        );
    }

    private static AutomationRecommendationEntity expansionFallbackRecommendation(String countryCodes) {
        return AutomationRecommendationEntity.create(
                AutomationRecommendationEntity.AutomationRecommendationCreation.builder()
                        .ownerUserId("user-1")
                        .metaAccountId(ACCOUNT_ID)
                        .action(RuleAction.EXPAND_COUNTRIES)
                        .severity(dev.aidropshipping.metaadsexchange.automation.persistence.AutomationSeverity.MEDIUM)
                        .moduleName("Country expansion")
                        .reason("Winner is healthy")
                        .metaAdsetId("adset-1")
                        .metaAdId("ad-1")
                        .expansionCountryCodes(countryCodes)
                        .build()
        );
    }

    private void setupEvaluateSnapshot(
            LocalDate today,
            MarketingQualitySnapshotEntity snapshot,
            Optional<MarketingQualitySnapshotEntity> previous
    ) {
        when(policyRepository.findFirstByOwnerUserIdAndMetaAccountIdAndEnabledTrueOrderByCreatedAtDesc("user-1", ACCOUNT_ID))
                .thenReturn(Optional.empty());
        when(snapshotRepository.findAllByOwnerUserIdAndMetaAccountIdAndSnapshotDateBetweenOrderBySnapshotDateDesc(
                "user-1",
                ACCOUNT_ID,
                today.minusDays(7),
                today
        )).thenReturn(List.of(snapshot));
        when(snapshotRepository.findFirstByOwnerUserIdAndMetaAccountIdAndMetaCampaignIdAndMetaAdsetIdAndMetaAdIdAndCountryCodeAndProductIdAndBrandIdAndSnapshotDateBeforeOrderBySnapshotDateDesc(
                "user-1",
                ACCOUNT_ID,
                snapshot.getMetaCampaignId(),
                snapshot.getMetaAdsetId(),
                snapshot.getMetaAdId(),
                snapshot.getCountryCode(),snapshot.getProductId(),snapshot.getBrandId(),
                snapshot.getSnapshotDate()
        )).thenReturn(previous);
        whenNoPendingRecommendationExists();
        when(recommendationRepository.save(any(AutomationRecommendationEntity.class)))
                .thenAnswer(invocation -> invocation.getArgument(0));
    }

    private void whenNoPendingRecommendationExists() {
        when(recommendationRepository.findFirstByOwnerUserIdAndMetaAccountIdAndQualitySnapshotIdAndActionAndStatus(
                any(),
                any(),
                any(),
                any(),
                any()
        )).thenReturn(Optional.empty());
    }

    private static AutomationEvaluateRequest evaluateRequest(LocalDate today) {
        return new AutomationEvaluateRequest(today.minusDays(7), today, null, null, null, List.of(), null, null);
    }

    private static MarketingQualitySnapshotEntity campaignLevelStopLoss(LocalDate date) {
        return MarketingQualitySnapshotEntity.create(
                MarketingQualitySnapshotEntity.MarketingQualitySnapshotCreation.builder()
                        .ownerUserId("user-1")
                        .metaAccountId(ACCOUNT_ID)
                        .snapshotDate(date)
                        .metaCampaignId("campaign-1")
                        .countryCode("PL")
                        .spend(BigDecimal.valueOf(350))
                        .attributedRevenue(BigDecimal.ZERO)
                        .totalRevenue(BigDecimal.ZERO)
                        .qualityEvidence(evidence("0","0","0"))
                        .grossMarginRate(BigDecimal.ZERO)
                        .refundRate(BigDecimal.ZERO)
                        .chargebackRate(BigDecimal.ZERO)
                        .purchases(0L)
                        .clicks(100L)
                        .impressions(10_000L)
                        .supportTickets(0L)
                        .deliveryComplaints(0L)
                        .cashConversionCycleDays(7)
                        .build()
        );
    }

    private static AutomationRecommendationEntity pendingRecommendation(
            MarketingQualitySnapshotEntity snapshot,
            RuleAction action
    ) {
        return AutomationRecommendationEntity.create(
                AutomationRecommendationEntity.AutomationRecommendationCreation.builder()
                        .ownerUserId(snapshot.getOwnerUserId())
                        .metaAccountId(snapshot.getMetaAccountId())
                        .qualitySnapshotId(snapshot.getId())
                        .qualitySnapshotRevision(snapshot.getRevision())
                        .evaluationThresholdsJson(thresholdJson())
                        .countryCode(snapshot.getCountryCode())
                        .productId(snapshot.getProductId())
                        .brandId(snapshot.getBrandId())
                        .action(action)
                        .severity(dev.aidropshipping.metaadsexchange.automation.persistence.AutomationSeverity.MEDIUM)
                        .moduleName("Scaling rules")
                        .reason("Existing recommendation")
                        .metaCampaignId(snapshot.getMetaCampaignId())
                        .metaAdsetId(snapshot.getMetaAdsetId())
                        .metaAdId(snapshot.getMetaAdId())
                        .build()
        );
    }

    private static MarketingQualitySnapshotEntity adSetLevelFatigue(LocalDate date, long clicks, long impressions) {
        return MarketingQualitySnapshotEntity.create(
                MarketingQualitySnapshotEntity.MarketingQualitySnapshotCreation.builder()
                        .ownerUserId("user-1")
                        .metaAccountId(ACCOUNT_ID)
                        .snapshotDate(date)
                        .metaCampaignId("campaign-1")
                        .metaAdsetId("adset-1")
                        .countryCode("PL")
                        .spend(BigDecimal.valueOf(100))
                        .attributedRevenue(BigDecimal.valueOf(250))
                        .totalRevenue(BigDecimal.valueOf(300))
                        .qualityEvidence(evidence("7","489","250"))
                        .grossMarginRate(BigDecimal.valueOf(0.5))
                        .refundRate(BigDecimal.valueOf(0.02))
                        .chargebackRate(BigDecimal.valueOf(0.002))
                        .purchases(3L)
                        .clicks(clicks)
                        .impressions(impressions)
                        .supportTickets(0L)
                        .deliveryComplaints(0L)
                        .cashConversionCycleDays(7)
                        .build()
        );
    }


    // --- Propozycje z zewnątrz (opinia AI w panelu) ---

    private static MetaCampaignEntity ownCampaign(String id) {
        return MetaCampaignEntity.create("act_123",
                new MetaCampaignSummary(id, "GLIMBO TEST", "OUTCOME_SALES", "ACTIVE", "ACTIVE", "2026-09-15T16:19:51+0200"),
                Instant.now());
    }

    @Test
    void submitStoresExternalPauseAdRecommendationAsPendingWithoutRuleEvidence() {
        when(campaignRepository.findByAdAccountIdAndMetaCampaignId("act_123", "campaign-1")).thenReturn(Optional.of(ownCampaign("campaign-1")));
        when(recommendationRepository.findAllByOwnerUserIdAndMetaAccountIdAndStatusOrderByCreatedAtDesc("user-1", ACCOUNT_ID, AutomationRecommendationStatus.PENDING_APPROVAL))
                .thenReturn(List.of());
        when(recommendationRepository.save(any())).thenAnswer(invocation -> invocation.getArgument(0));

        var saved = service.submit(ACCOUNT_ID, "user-1", new AutomationSubmitRecommendationRequest(
                RuleAction.PAUSE_AD, null, "Opinia AI", "Nie idzie: 90 zł bez zakupu", "campaign-1", "adset-1", "ad-1", "prod-1", "brand-1", null));

        assertThat(saved.getStatus()).isEqualTo(AutomationRecommendationStatus.PENDING_APPROVAL);
        assertThat(saved.isExternal()).isTrue();
        assertThat(saved.getSeverity()).isEqualTo(dev.aidropshipping.metaadsexchange.automation.persistence.AutomationSeverity.MEDIUM);
        assertThat(saved.getQualitySnapshotId()).isNull();
        assertThat(saved.getMetaAdId()).isEqualTo("ad-1");
    }

    @Test
    void submitExpiresOlderPendingExternalRecommendationForTheSameTarget() {
        when(campaignRepository.findByAdAccountIdAndMetaCampaignId("act_123", "campaign-1")).thenReturn(Optional.of(ownCampaign("campaign-1")));
        var older = AutomationRecommendationEntity.create(AutomationRecommendationEntity.AutomationRecommendationCreation.builder()
                .ownerUserId("user-1").metaAccountId(ACCOUNT_ID).action(RuleAction.PAUSE_AD)
                .severity(dev.aidropshipping.metaadsexchange.automation.persistence.AutomationSeverity.HIGH)
                .moduleName("Opinia AI").source(dev.aidropshipping.metaadsexchange.automation.persistence.AutomationRecommendationSource.EXTERNAL)
                .reason("stara").metaCampaignId("campaign-1").metaAdsetId("adset-1").metaAdId("ad-1").build());
        when(recommendationRepository.findAllByOwnerUserIdAndMetaAccountIdAndStatusOrderByCreatedAtDesc("user-1", ACCOUNT_ID, AutomationRecommendationStatus.PENDING_APPROVAL))
                .thenReturn(List.of(older));
        when(recommendationRepository.save(any())).thenAnswer(invocation -> invocation.getArgument(0));

        service.submit(ACCOUNT_ID, "user-1", new AutomationSubmitRecommendationRequest(
                RuleAction.PAUSE_AD, null, "Opinia AI", "nowa", "campaign-1", "adset-1", "ad-1", null, null, null));

        assertThat(older.getStatus()).isEqualTo(AutomationRecommendationStatus.EXPIRED);
    }

    @Test
    void submitRejectsCampaignOutsideTheAccountAndPauseAdWithoutAdId() {
        when(campaignRepository.findByAdAccountIdAndMetaCampaignId("act_123", "obca")).thenReturn(Optional.empty());
        assertThatThrownBy(() -> service.submit(ACCOUNT_ID, "user-1", new AutomationSubmitRecommendationRequest(
                RuleAction.PAUSE_AD, null, "Opinia AI", "x", "obca", "adset-1", "ad-1", null, null, null)))
                .isInstanceOf(IllegalArgumentException.class).hasMessageContaining("does not belong");
        when(campaignRepository.findByAdAccountIdAndMetaCampaignId("act_123", "campaign-1")).thenReturn(Optional.of(ownCampaign("campaign-1")));
        assertThatThrownBy(() -> service.submit(ACCOUNT_ID, "user-1", new AutomationSubmitRecommendationRequest(
                RuleAction.PAUSE_AD, null, "Opinia AI", "x", "campaign-1", "adset-1", null, null, null, null)))
                .isInstanceOf(IllegalArgumentException.class).hasMessageContaining("requires metaAdId");
    }

    @Test
    void approveExecutesExternalPauseAdWithoutRuleEngineEvidence() {
        var recommendation = AutomationRecommendationEntity.create(AutomationRecommendationEntity.AutomationRecommendationCreation.builder()
                .ownerUserId("user-1").metaAccountId(ACCOUNT_ID).action(RuleAction.PAUSE_AD)
                .severity(dev.aidropshipping.metaadsexchange.automation.persistence.AutomationSeverity.HIGH)
                .moduleName("Opinia AI").source(dev.aidropshipping.metaadsexchange.automation.persistence.AutomationRecommendationSource.EXTERNAL)
                .reason("Nie idzie").metaCampaignId("campaign-1").metaAdsetId("adset-1").metaAdId("ad-1").build());
        when(campaignRepository.findByAdAccountIdAndMetaCampaignId("act_123", "campaign-1")).thenReturn(Optional.of(ownCampaign("campaign-1")));
        when(recommendationRepository.findForApproval(recommendation.getId(), "user-1", ACCOUNT_ID)).thenReturn(Optional.of(recommendation));
        when(executionRepository.findByOwnerUserIdAndIdempotencyKey("user-1", "ai-1")).thenReturn(Optional.empty());
        when(managementService.execute(any())).thenReturn(MetaAdManagementResult.completed("Ad paused", "ad-1"));

        var execution = service.approve(ACCOUNT_ID, "user-1", recommendation.getId(),
                new AutomationApproveRequest("ai-1", null, null, null, null, null));

        ArgumentCaptor<MetaAdsCommand> command = ArgumentCaptor.captor();
        verify(managementService).execute(command.capture());
        assertThat(command.getValue().type()).isEqualTo(MetaAdsCommandType.PAUSE_AD);
        assertThat(command.getValue().adId()).isEqualTo("ad-1");
        assertThat(execution.getStatus()).isEqualTo(dev.aidropshipping.metaadsexchange.automation.persistence.AutomationActionExecutionStatus.COMPLETED);
        assertThat(recommendation.getStatus()).isEqualTo(AutomationRecommendationStatus.COMPLETED);
        verify(snapshotRepository, never()).findForDecision(any(), any(), any());
    }

    private static MetaAccountEntity account() {
        return MetaAccountEntity.create(MetaAccountEntity.MetaAccountCreation.builder()
                .ownerUserId("user-1")
                .name("Sandbox")
                .metaAccountId("act_123")
                .encryptedAccessToken("encrypted-token")
                .build());
    }

    private static MetaAdSetEntity adSet(String id, String dailyBudget) {
        return MetaAdSetEntity.create(
                "act_123",
                new MetaAdSetSummary(id, "campaign-1", "Ad set", "PAUSED", "PAUSED", dailyBudget, null, null, null),
                Instant.now()
        );
    }
}
