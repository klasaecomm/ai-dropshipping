package dev.aidropshipping.metaadsexchange;

import org.junit.jupiter.api.Test;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import dev.aidropshipping.metaadsexchange.automation.application.*;
import dev.aidropshipping.metaadsexchange.automation.persistence.*;
import dev.aidropshipping.metaadsexchange.automation.domain.*;
import dev.aidropshipping.metaadsexchange.meta.application.MetaAdManagementService;
import dev.aidropshipping.metaadsexchange.meta.application.MetaAdManagementResult;
import dev.aidropshipping.metaadsexchange.meta.application.MetaAdSetSummary;
import dev.aidropshipping.metaadsexchange.web.dto.*;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import static org.mockito.Mockito.*;
import static org.mockito.ArgumentMatchers.any;

import dev.aidropshipping.metaadsexchange.meta.application.MetaCampaignReadModelService;
import dev.aidropshipping.metaadsexchange.meta.application.MetaCampaignBusinessBinding;
import dev.aidropshipping.metaadsexchange.meta.application.MetaCampaignSummary;
import dev.aidropshipping.metaadsexchange.meta.persistence.*;
import dev.aidropshipping.metaadsexchange.meta.web.MetaResponseMapper;
import java.util.UUID;
import java.time.Instant;
import org.springframework.data.domain.PageRequest;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.containers.RabbitMQContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

@SpringBootTest
@Testcontainers(disabledWithoutDocker = true)
class MetaAdsExchangeTestcontainersIT {

    @Container
    static final PostgreSQLContainer<?> POSTGRES = new PostgreSQLContainer<>("postgres:16-alpine")
            .withDatabaseName("meta-ads")
            .withUsername("meta-ads")
            .withPassword("meta-ads");

    @Container
    static final RabbitMQContainer RABBITMQ = new RabbitMQContainer("rabbitmq:3.13-management-alpine");

    @DynamicPropertySource
    static void properties(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        registry.add("spring.datasource.username", POSTGRES::getUsername);
        registry.add("spring.datasource.password", POSTGRES::getPassword);
        registry.add("spring.datasource.driver-class-name", () -> "org.postgresql.Driver");
        registry.add("spring.rabbitmq.host", RABBITMQ::getHost);
        registry.add("spring.rabbitmq.port", RABBITMQ::getAmqpPort);
        registry.add("spring.rabbitmq.username", RABBITMQ::getAdminUsername);
        registry.add("spring.rabbitmq.password", RABBITMQ::getAdminPassword);
        registry.add("app.security.enabled", () -> "false");
        registry.add("app.meta.account-health-check.enabled", () -> "false");
        registry.add("app.meta.campaign-refresh-enabled", () -> "false");
        registry.add("management.tracing.enabled", () -> "false");
        registry.add("spring.liquibase.contexts", () -> "app");
    }

    @Autowired
    JdbcTemplate jdbcTemplate;

    @Autowired org.springframework.transaction.PlatformTransactionManager transactionManager;

    @Autowired MetaAccountRepository bindingAccounts;
    @Autowired MetaCampaignRepository bindingCampaigns;
    @Autowired MetaFullLaunchRequestRepository bindingLaunches;
    @Autowired MetaCampaignLaunchRequestRepository bindingLegacy;
    @Autowired MetaCampaignReadModelService bindingReadModel;
    @Autowired MetaResponseMapper bindingMapper;
    @Autowired dev.aidropshipping.metaadsexchange.meta.application.MetaCampaignCopyLineage copyLineage;

    @Autowired MarketingQualityService qualityService;
    @Autowired MarketingQualitySnapshotRepository qualitySnapshots;
    @Autowired AutomationRecommendationService recommendations;
    @Autowired AutomationExecutionInspectionService inspections;
    @Autowired AutomationRecommendationRepository recommendationRows;
    @Autowired AutomationActionExecutionRepository executionRows;
    @Autowired MetaAdSetRepository qualityAdSets;
    @MockitoBean MetaAdManagementService automationMeta;
    @MockitoBean AlertService automationAlerts;
    @MockitoBean dev.aidropshipping.metaadsexchange.automation.application.MarketingQualityRefreshService sourceObservations;

    @Autowired dev.aidropshipping.metaadsexchange.meta.application.MetaOperationJournal operationJournal;
    @Autowired org.springframework.transaction.PlatformTransactionManager journalTransactions;

    private dev.aidropshipping.metaadsexchange.meta.application.MetaAdsCommand journalCommand() {
        return new dev.aidropshipping.metaadsexchange.meta.application.MetaAdsCommand(UUID.randomUUID().toString(),"journal-owner",
                UUID.randomUUID().toString(),UUID.randomUUID(),dev.aidropshipping.metaadsexchange.meta.application.MetaAdsCommandType.CLONE_WINNER_TO_COUNTRY,
                "test",CampaignPreset.SALES,null,null,null,null,List.of("DE"),"source");
    }

    @Test void operationJournalCommitsBeforeDispatchAndSurvivesOuterRollback() {
        var command=journalCommand();var calls=new java.util.concurrent.atomic.AtomicInteger();
        var outer=new org.springframework.transaction.support.TransactionTemplate(journalTransactions);
        assertThatThrownBy(()->outer.execute(status->{
            operationJournal.perform(command,"copy:DE","CAMPAIGN_COPY","DE",null,java.util.Map.of("source","source"),()->{
                assertThat(TransactionSynchronizationManager.isActualTransactionActive()).isFalse();
                assertThat(operationJournal.list(command.metaAccountId(),command.ownerUserId(),command.idempotencyKey()).getFirst().status()).isEqualTo("STARTED");
                calls.incrementAndGet();return "copy-id";
            });
            throw new IllegalStateException("outer rollback");
        })).hasMessage("outer rollback");
        assertThat(operationJournal.perform(command,"copy:DE","CAMPAIGN_COPY","DE",null,java.util.Map.of("source","source"),()->{
            calls.incrementAndGet();return "duplicate";
        })).isEqualTo("copy-id");
        assertThat(calls.get()).isEqualTo(1);
        assertThat(operationJournal.list(command.metaAccountId(),command.ownerUserId(),command.idempotencyKey()).getFirst().status()).isEqualTo("COMPLETED");
    }

    @Test void journalFailureKeepsEarlierReceiptsAndDoesNotRetryUncertainStep() {
        var command=journalCommand();var calls=new java.util.concurrent.atomic.AtomicInteger();
        operationJournal.perform(command,"copy:DE","CAMPAIGN_COPY","DE",null,java.util.Map.of(),()->"copy-id");
        assertThatThrownBy(()->operationJournal.perform(command,"set:DE","ADSET_COUNTRY","DE","set-id",java.util.Map.of(),()->{
            calls.incrementAndGet();throw new IllegalStateException("provider-body-must-not-be-stored");
        })).isInstanceOf(IllegalStateException.class);
        assertThatThrownBy(()->operationJournal.perform(command,"set:DE","ADSET_COUNTRY","DE","set-id",java.util.Map.of(),()->{
            calls.incrementAndGet();return "set-id";
        })).hasMessageContaining("no confirmed outcome");
        var steps=operationJournal.list(command.metaAccountId(),command.ownerUserId(),command.idempotencyKey());
        assertThat(steps).hasSize(2);assertThat(steps.get(0).targetId()).isEqualTo("copy-id");
        assertThat(steps.get(1).status()).isEqualTo("UNCERTAIN");assertThat(steps.get(1).targetId()).isEqualTo("set-id");
        assertThat(steps.get(1).lastError()).doesNotContain("provider-body");assertThat(calls.get()).isEqualTo(1);
    }

    @Test void libraryReceiptSurvivesCallerRollbackAndCannotCrossAccountOrOwner() {
        var command=journalCommand();var key="library:"+UUID.randomUUID();var assetId=UUID.randomUUID().toString();
        var calls=new java.util.concurrent.atomic.AtomicInteger();
        var tx=new org.springframework.transaction.support.TransactionTemplate(transactionManager);
        tx.executeWithoutResult(status -> {
            assertThat(operationJournal.performLibraryAssetImport(command.ownerUserId(),command.metaAccountId(),key,
                    java.util.Map.of("checksum","a".repeat(64)),()->{calls.incrementAndGet();return assetId;})).isEqualTo(assetId);
            status.setRollbackOnly();
        });
        assertThat(operationJournal.performLibraryAssetImport(command.ownerUserId(),command.metaAccountId(),key,
                java.util.Map.of("checksum","a".repeat(64)),()->{throw new AssertionError("duplicate upload");})).isEqualTo(assetId);
        assertThat(calls.get()).isEqualTo(1);
        assertThat(operationJournal.list(command.metaAccountId(),command.ownerUserId(),key).getFirst().operation()).isEqualTo("LIBRARY_ASSET_UPLOAD");
        assertThat(operationJournal.list(UUID.randomUUID(),command.ownerUserId(),key)).isEmpty();
        assertThat(operationJournal.list(command.metaAccountId(),"other",key)).isEmpty();
    }

    @Test void concurrentJournalRequestsCannotDispatchTheSameWrite() throws Exception {
        var command=journalCommand();var entered=new CountDownLatch(1);var finish=new CountDownLatch(1);
        var calls=new java.util.concurrent.atomic.AtomicInteger();
        try(var pool=Executors.newFixedThreadPool(2)) {
            var first=pool.submit(()->operationJournal.perform(command,"copy:DE","CAMPAIGN_COPY","DE",null,java.util.Map.of(),()->{
                calls.incrementAndGet();entered.countDown();
                try {if(!finish.await(10,TimeUnit.SECONDS))throw new IllegalStateException("test timeout");}
                catch(InterruptedException e){throw new IllegalStateException(e);}return "copy-id";
            }));
            try {
                assertThat(entered.await(10,TimeUnit.SECONDS)).isTrue();
                assertThatThrownBy(()->operationJournal.perform(command,"copy:DE","CAMPAIGN_COPY","DE",null,java.util.Map.of(),()->{
                    calls.incrementAndGet();return "duplicate";
                })).hasMessageContaining("no confirmed outcome");
            } finally {finish.countDown();}
            assertThat(first.get(10,TimeUnit.SECONDS)).isEqualTo("copy-id");assertThat(calls.get()).isEqualTo(1);
        }
    }

    @Test void journalCanonicalizesMapOrderAndRejectsChangedRequestsAndForeignReaders() {
        var command=journalCommand();var first=new java.util.LinkedHashMap<String,Object>();first.put("b",2);first.put("a",java.util.Map.of("d",4,"c",3));
        operationJournal.perform(command,"copy:DE","CAMPAIGN_COPY","DE",null,first,()->"copy-id");
        var second=new java.util.LinkedHashMap<String,Object>();second.put("a",java.util.Map.of("c",3,"d",4));second.put("b",2);
        assertThat(operationJournal.perform(command,"copy:DE","CAMPAIGN_COPY","DE",null,second,()->{throw new AssertionError("replayed");})).isEqualTo("copy-id");
        assertThatThrownBy(()->operationJournal.perform(command,"copy:DE","CAMPAIGN_COPY","DE",null,java.util.Map.of("b",3),()->"wrong"))
                .hasMessageContaining("different request");
        assertThat(operationJournal.list(UUID.randomUUID(),command.ownerUserId(),command.idempotencyKey())).isEmpty();
        assertThat(operationJournal.list(command.metaAccountId(),"other-owner",command.idempotencyKey())).isEmpty();
    }

    @Test void journalReceiptCommitFailureLeavesDurableStartedClaimWithoutRedispatch() {
        var command=journalCommand();var calls=new java.util.concurrent.atomic.AtomicInteger();
        jdbcTemplate.execute("CREATE FUNCTION fail_journal_receipt() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.idempotency_key='"+command.idempotencyKey()+"' AND NEW.status='COMPLETED' THEN RAISE EXCEPTION 'test receipt failure'; END IF; RETURN NEW; END $$");
        jdbcTemplate.execute("CREATE TRIGGER fail_journal_receipt BEFORE UPDATE ON meta_operation_steps FOR EACH ROW EXECUTE FUNCTION fail_journal_receipt()");
        try {
            assertThatThrownBy(()->operationJournal.perform(command,"copy:DE","CAMPAIGN_COPY","DE",null,java.util.Map.of(),()->{calls.incrementAndGet();return "copy-id";})).isInstanceOf(RuntimeException.class);
        } finally {
            jdbcTemplate.execute("DROP TRIGGER fail_journal_receipt ON meta_operation_steps");jdbcTemplate.execute("DROP FUNCTION fail_journal_receipt()");
        }
        assertThat(operationJournal.list(command.metaAccountId(),command.ownerUserId(),command.idempotencyKey()).getFirst().status()).isEqualTo("STARTED");
        assertThatThrownBy(()->operationJournal.perform(command,"copy:DE","CAMPAIGN_COPY","DE",null,java.util.Map.of(),()->{calls.incrementAndGet();return "duplicate";}))
                .hasMessageContaining("no confirmed outcome");assertThat(calls.get()).isEqualTo(1);
    }

    @Test
    void verifiedQualityPersistsActualAmountsAndRevisionAndRejectsDowngradeOrWrongBinding() {
        var fixture = qualityFixture();
        var first = qualityService.ingestSnapshot(fixture.account().getId(), fixture.owner(), fixture.request());
        assertThat(qualitySnapshots.findById(first.getId()).orElseThrow().qualityEvidence()).isEqualTo(fixture.request().qualityEvidence());
        var updated = qualityService.ingestSnapshot(fixture.account().getId(), fixture.owner(), fixture.request());
        assertThat(updated.getId()).isEqualTo(first.getId());
        // Identical content is a no-op in Hibernate; changed evidence must invalidate recommendations.
        var refreshed = qualityRequest(fixture, fixture.request().snapshotDate(), "product", fixture.adset(), qualityEvidence(Instant.now()));
        qualityService.ingestSnapshot(fixture.account().getId(), fixture.owner(), refreshed);
        assertThat(qualitySnapshots.findById(first.getId()).orElseThrow().getRevision()).isGreaterThan(first.getRevision());
        assertThatThrownBy(() -> qualityService.ingestSnapshot(fixture.account().getId(), fixture.owner(),
                qualityRequest(fixture, fixture.request().snapshotDate(), "product", fixture.adset(), null)))
                .isInstanceOf(IllegalArgumentException.class).hasMessageContaining("older or unverified");
        assertThatThrownBy(() -> qualityService.ingestSnapshot(fixture.account().getId(), fixture.owner(),
                qualityRequest(fixture, fixture.request().snapshotDate(), "another-product", fixture.adset(), qualityEvidence(Instant.now()))))
                .isInstanceOf(IllegalArgumentException.class).hasMessageContaining("business binding");
        assertThatThrownBy(() -> qualityService.ingestSnapshot(fixture.account().getId(), fixture.owner(),
                qualityRequest(fixture, fixture.request().snapshotDate(), "product", fixture.adset(), qualityEvidence(Instant.now().minusSeconds(901)))))
                .isInstanceOf(IllegalArgumentException.class).hasMessageContaining("stale");
        assertThatThrownBy(() -> qualityService.ingestSnapshot(fixture.account().getId(), "different-owner", fixture.request()))
                .isInstanceOf(RuntimeException.class);
        verifyNoInteractions(automationMeta);
    }

    @Test
    void concurrentApprovalCommitsClaimBeforeMetaAndCannotRepeatWithAnotherKey() throws Exception {
        var fixture = qualityFixture();
        var recommendation = evaluatePause(fixture);
        var entered = new CountDownLatch(1);
        var finish = new CountDownLatch(1);
        when(automationMeta.execute(any())).thenAnswer(call -> {
            assertThat(TransactionSynchronizationManager.isActualTransactionActive()).isTrue();
            var durable = executionRows.findFirstByRecommendationIdOrderByCreatedAtAsc(recommendation.getId()).orElseThrow();
            assertThat(durable.getStatus()).isEqualTo(AutomationActionExecutionStatus.EXECUTING);
            assertThat(durable.getCommandPayload()).contains(fixture.adset()).contains("PAUSE_ADSET");
            assertThat(recommendationRows.findById(recommendation.getId()).orElseThrow().getStatus()).isEqualTo(AutomationRecommendationStatus.EXECUTING);
            entered.countDown();
            assertThat(finish.await(10, TimeUnit.SECONDS)).isTrue();
            return MetaAdManagementResult.completed("Test adapter only", fixture.adset());
        });
        try (var threads = Executors.newFixedThreadPool(2)) {
            var first = threads.submit(() -> approve(fixture, recommendation, "first"));
            try {
                assertThat(entered.await(10, TimeUnit.SECONDS)).isTrue();
                var second = threads.submit(() -> approve(fixture, recommendation, "second"));
                assertThat(second.get(5, TimeUnit.SECONDS).getStatus()).isEqualTo(AutomationActionExecutionStatus.EXECUTING);
            } finally { finish.countDown(); }
            assertThat(first.get(10, TimeUnit.SECONDS).getStatus()).isEqualTo(AutomationActionExecutionStatus.COMPLETED);
        }
        assertThatThrownBy(() -> recommendations.reject(fixture.account().getId(), fixture.owner(), recommendation.getId(), null))
                .isInstanceOf(IllegalStateException.class);
        assertThat(approve(fixture, recommendation, "third").getStatus()).isEqualTo(AutomationActionExecutionStatus.COMPLETED);
        verify(automationMeta, times(1)).execute(any());
    }

    @Test
    void interruptedExternalCallLeavesDurableAttemptAndRetryDoesNotDispatchIt() {
        var fixture = qualityFixture();
        var recommendation = evaluatePause(fixture);
        when(automationMeta.execute(any())).thenThrow(new AssertionError("simulated process interruption after dispatch"));
        assertThatThrownBy(() -> approve(fixture, recommendation, "interrupted")).isInstanceOf(AssertionError.class);
        assertThat(approve(fixture, recommendation, "retry").getStatus()).isEqualTo(AutomationActionExecutionStatus.EXECUTING);
        verify(automationMeta, times(1)).execute(any());
    }

    @Test
    void uncertainMetaResponseIsRecordedAndCannotBeAutomaticallyRetried() {
        var fixture = qualityFixture();
        var recommendation = evaluatePause(fixture);
        when(automationMeta.execute(any())).thenThrow(new IllegalStateException("timeout after sending request"));
        assertThat(approve(fixture, recommendation, "timeout").getStatus()).isEqualTo(AutomationActionExecutionStatus.UNCERTAIN);
        assertThat(approve(fixture, recommendation, "retry").getStatus()).isEqualTo(AutomationActionExecutionStatus.UNCERTAIN);
        assertThat(recommendationRows.findById(recommendation.getId()).orElseThrow().getStatus()).isEqualTo(AutomationRecommendationStatus.UNCERTAIN);
        verify(automationMeta, times(1)).execute(any());
    }

    @Test
    void partialOutcomeRetainsKnownTargetsAndInspectionIsScopedReadOnly() {
        var fixture = qualityFixture();
        var recommendation = evaluatePause(fixture);
        var empty = inspections.inspect(fixture.account().getId(), fixture.owner(), recommendation.getId());
        assertThat(empty.execution()).isNull();
        assertThat(empty.steps()).isEmpty();
        when(automationMeta.execute(any())).thenAnswer(call -> {
            dev.aidropshipping.metaadsexchange.meta.application.MetaAdsCommand command = call.getArgument(0);
            operationJournal.perform(command, "copy:DE", "CAMPAIGN_COPY", "DE", null,
                    java.util.Map.of("sourceCampaignId", "source"), () -> "confirmed-copy");
            return MetaAdManagementResult.failed("Readback interrupted", "confirmed-copy");
        });
        approve(fixture, recommendation, "partial");
        var result = inspections.inspect(fixture.account().getId(), fixture.owner(), recommendation.getId());
        assertThat(result.execution().getStatus()).isEqualTo(AutomationActionExecutionStatus.UNCERTAIN);
        assertThat(result.execution().getTargetId()).isEqualTo("confirmed-copy");
        assertThat(result.steps()).hasSize(1);
        assertThat(result.steps().getFirst().targetId()).isEqualTo("confirmed-copy");
        assertThat(result.steps().getFirst().status()).isEqualTo("COMPLETED");
        inspections.inspect(fixture.account().getId(), fixture.owner(), recommendation.getId());
        var other = qualityFixture();
        assertThatThrownBy(() -> inspections.inspect(other.account().getId(), other.owner(), recommendation.getId()))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> inspections.inspect(fixture.account().getId(), other.owner(), recommendation.getId()))
                .isInstanceOf(RuntimeException.class);
        verify(automationMeta, times(1)).execute(any());
    }

    @Test
    void outcomeDatabaseFailureDoesNotEraseClaimOrRepeatExternalChange() {
        var fixture = qualityFixture();
        var recommendation = evaluatePause(fixture);
        when(automationMeta.execute(any())).thenReturn(MetaAdManagementResult.completed("Test adapter only", fixture.adset()));
        jdbcTemplate.execute("CREATE FUNCTION test_fail_approval_outcome() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.recommendation_id = '"
                + recommendation.getId() + "'::uuid AND NEW.status = 'COMPLETED' THEN RAISE EXCEPTION 'simulated outcome commit failure'; END IF; RETURN NEW; END $$");
        jdbcTemplate.execute("CREATE TRIGGER test_fail_approval_outcome BEFORE UPDATE ON automation_action_executions FOR EACH ROW EXECUTE FUNCTION test_fail_approval_outcome()");
        try {
            assertThatThrownBy(() -> approve(fixture, recommendation, "commit-failure")).isInstanceOf(RuntimeException.class);
        } finally {
            jdbcTemplate.execute("DROP TRIGGER test_fail_approval_outcome ON automation_action_executions");
            jdbcTemplate.execute("DROP FUNCTION test_fail_approval_outcome()");
        }
        assertThat(approve(fixture, recommendation, "retry").getStatus()).isEqualTo(AutomationActionExecutionStatus.EXECUTING);
        verify(automationMeta, times(1)).execute(any());
    }

    @Test
    void notificationFailureCannotUndoCompletedAction() {
        var fixture = qualityFixture();
        var recommendation = evaluatePause(fixture);
        when(automationMeta.execute(any())).thenReturn(MetaAdManagementResult.completed("Test adapter only", fixture.adset()));
        doThrow(new IllegalStateException("notification store unavailable")).when(automationAlerts).recommendationApproved(any(), any());
        var result = approve(fixture, recommendation, "notify-failure");
        assertThat(executionRows.findById(result.getId()).orElseThrow().getStatus()).isEqualTo(AutomationActionExecutionStatus.COMPLETED);
        assertThat(recommendationRows.findById(recommendation.getId()).orElseThrow().getStatus()).isEqualTo(AutomationRecommendationStatus.COMPLETED);
    }

    @Test
    void changedLiveLedgerBlocksApprovalEvenWhenStoredSnapshotRevisionIsUnchanged() {
        var fixture=qualityFixture();
        var recommendation=evaluatePause(fixture);
        var changedEvidence=new QualityEvidence(2,QualityEvidence.SOURCE,"PLN","Europe/Warsaw",Instant.now(),true,false,
                BigDecimal.ZERO,BigDecimal.ZERO,BigDecimal.ZERO,null,null,0L,0L,null,null,null);
        var changed=qualityRequest(fixture,fixture.request().snapshotDate(),"product",fixture.adset(),changedEvidence);
        when(sourceObservations.observe(any(),any(),any(),any())).thenReturn(
                new dev.aidropshipping.metaadsexchange.automation.application.MarketingQualityRefreshService.Observation(List.of(changed),0,Instant.now()));
        assertThatThrownBy(()->approve(fixture,recommendation,"new-webhook"))
                .isInstanceOf(IllegalArgumentException.class).hasMessageContaining("Source payment or Meta data changed");
        assertThat(executionRows.findFirstByRecommendationIdOrderByCreatedAtAsc(recommendation.getId())).isEmpty();
        assertThat(recommendationRows.findById(recommendation.getId()).orElseThrow().getStatus()).isEqualTo(AutomationRecommendationStatus.PENDING_APPROVAL);
        verifyNoInteractions(automationMeta);
    }

    @Test
    void changedSnapshotOrConflictingBindingBlocksApprovalBeforeDispatch() {
        var fixture = qualityFixture();
        var recommendation = evaluatePause(fixture);
        qualityService.ingestSnapshot(fixture.account().getId(), fixture.owner(),
                qualityRequest(fixture, fixture.request().snapshotDate(), "product", fixture.adset(), qualityEvidence(Instant.now())));
        assertThatThrownBy(() -> approve(fixture, recommendation, "changed")).isInstanceOf(IllegalArgumentException.class).hasMessageContaining("changed");
        assertThat(executionRows.findFirstByRecommendationIdOrderByCreatedAtAsc(recommendation.getId())).isEmpty();
        var replacement = evaluatePause(fixture);
        bindingLaunch(fixture.owner(), fixture.account().getId(), fixture.campaign(), "conflicting-product", "brand");
        assertThatThrownBy(() -> approve(fixture, replacement, "conflict")).isInstanceOf(IllegalArgumentException.class).hasMessageContaining("binding");
        verifyNoInteractions(automationMeta);
    }

    @Test
    void staleEvidenceAndNewerDayBothInvalidateApprovalWithoutDispatch() {
        var fixture = qualityFixture();
        var recommendation = evaluatePause(fixture);
        jdbcTemplate.update("update marketing_quality_snapshots set quality_evidence_json = jsonb_set(quality_evidence_json::jsonb, '{observedAt}', to_jsonb(?::text))::text where id = ?",
                Instant.now().minusSeconds(901).toString(), recommendation.getQualitySnapshotId());
        assertThatThrownBy(() -> approve(fixture, recommendation, "stale")).isInstanceOf(IllegalArgumentException.class).hasMessageContaining("stale");
        assertThat(executionRows.findFirstByRecommendationIdOrderByCreatedAtAsc(recommendation.getId())).isEmpty();
        var other = qualityFixture();
        var yesterday = qualityRequest(other, other.request().snapshotDate().minusDays(1), "product", other.adset(), qualityEvidence(Instant.now()));
        qualityService.ingestSnapshot(other.account().getId(), other.owner(), yesterday);
        var historical = recommendations.evaluate(other.account().getId(), other.owner(), new AutomationEvaluateRequest(
                yesterday.snapshotDate(), yesterday.snapshotDate(), other.campaign(), other.adset(), null,List.of(),null,null))
                .stream().filter(r -> r.getAction() == RuleAction.PAUSE_AD_SET).findFirst().orElseThrow();
        qualityService.ingestSnapshot(other.account().getId(), other.owner(), other.request());
        assertThatThrownBy(() -> approve(other,historical,"newer")).isInstanceOf(IllegalArgumentException.class).hasMessageContaining("Newer quality");
        verifyNoInteractions(automationMeta);
    }

    @Test
    void expirationIsDurableEvenThoughApprovalReturnsAnError() {
        var fixture = qualityFixture();
        var recommendation = evaluatePause(fixture);
        jdbcTemplate.update("update automation_recommendations set expires_at = now() - interval '1 minute' where id = ?", recommendation.getId());
        assertThatThrownBy(() -> approve(fixture, recommendation, "expired")).isInstanceOf(AutomationRecommendationExpiredException.class);
        assertThat(recommendationRows.findById(recommendation.getId()).orElseThrow().getStatus()).isEqualTo(AutomationRecommendationStatus.EXPIRED);
        assertThat(executionRows.findFirstByRecommendationIdOrderByCreatedAtAsc(recommendation.getId())).isEmpty();
        verifyNoInteractions(automationMeta);
    }

    private AutomationActionExecutionEntity approve(QualityFixture fixture, AutomationRecommendationEntity recommendation, String key) {
        return recommendations.approve(fixture.account().getId(), fixture.owner(), recommendation.getId(),
                new AutomationApproveRequest(key, null, null, null, null, null));
    }
    private AutomationRecommendationEntity evaluatePause(QualityFixture fixture) {
        org.mockito.Mockito.when(sourceObservations.observe(org.mockito.ArgumentMatchers.eq(fixture.account().getId()),
                org.mockito.ArgumentMatchers.eq(fixture.owner()),org.mockito.ArgumentMatchers.any(),org.mockito.ArgumentMatchers.any()))
                .thenReturn(new dev.aidropshipping.metaadsexchange.automation.application.MarketingQualityRefreshService.Observation(
                        List.of(fixture.request()),0,Instant.now()));
        if (qualitySnapshots.findAllByOwnerUserIdAndMetaAccountIdAndSnapshotDateBetweenOrderBySnapshotDateDesc(fixture.owner(), fixture.account().getId(), fixture.request().snapshotDate(), fixture.request().snapshotDate()).isEmpty())
            qualityService.ingestSnapshot(fixture.account().getId(), fixture.owner(), fixture.request());
        return recommendations.evaluate(fixture.account().getId(), fixture.owner(), new AutomationEvaluateRequest(
                fixture.request().snapshotDate(), fixture.request().snapshotDate(), fixture.campaign(), fixture.adset(), null, List.of(), null, null))
                .stream().filter(r -> r.getAction() == RuleAction.PAUSE_AD_SET).findFirst().orElseThrow();
    }
    private QualityFixture qualityFixture() {
        String owner = "quality-" + UUID.randomUUID();
        var account = bindingAccounts.saveAndFlush(MetaAccountEntity.create(MetaAccountEntity.MetaAccountCreation.builder()
                .ownerUserId(owner).name("Quality test").metaAccountId("act_" + UUID.randomUUID()).encryptedAccessToken("test-only")
                .currency("PLN").timezone("Europe/Warsaw").build()));
        String campaign = "campaign-" + UUID.randomUUID();
        String adset = "adset-" + UUID.randomUUID();
        bindingCampaigns.saveAndFlush(MetaCampaignEntity.create(account.getMetaAccountId(),
                new MetaCampaignSummary(campaign, "Quality test", "OUTCOME_SALES", "PAUSED", "PAUSED", null), Instant.now()));
        qualityAdSets.saveAndFlush(MetaAdSetEntity.create(account.getMetaAccountId(),
                new MetaAdSetSummary(adset, campaign, "Quality test", "PAUSED", "PAUSED", "10000", null, null, null), Instant.now()));
        bindingLaunch(owner, account.getId(), campaign, "product", "brand");
        var fixture = new QualityFixture(owner, account, campaign, adset, null);
        return new QualityFixture(owner, account, campaign, adset,
                qualityRequest(fixture, LocalDate.now(ZoneId.of("Europe/Warsaw")), "product", adset, qualityEvidence(Instant.now())));
    }
    private MarketingQualitySnapshotRequest qualityRequest(QualityFixture fixture, LocalDate day, String product, String adset, QualityEvidence evidence) {
        return new MarketingQualitySnapshotRequest(day, fixture.campaign(), adset, null, null, product, "brand",
                new BigDecimal("350"), BigDecimal.ZERO, BigDecimal.ZERO, null, null, null,
                0L, 100L, 1000L, null, null, null, evidence);
    }
    private QualityEvidence qualityEvidence(Instant observed) {
        return new QualityEvidence(2, "STRIPE_UTM_LEDGER", "PLN", "Europe/Warsaw", observed, true, true,
                BigDecimal.ZERO, BigDecimal.ZERO, BigDecimal.ZERO, BigDecimal.ZERO, BigDecimal.ZERO, 0L, 0L, null, null, null);
    }
    private record QualityFixture(String owner, MetaAccountEntity account, String campaign, String adset, MarketingQualitySnapshotRequest request) {}

    @Test
    void businessBindingIsScopedToAccountOwnerAndConfirmedCampaignAndReachesReadDto() {
        String owner = "binding-" + UUID.randomUUID();
        var account = bindingAccount(owner);
        var foreign = bindingAccount(owner);
        String campaignId = "binding-campaign-" + UUID.randomUUID();
        bindingCampaigns.saveAndFlush(MetaCampaignEntity.create(account.getMetaAccountId(),
                new MetaCampaignSummary(campaignId,"Same name","OUTCOME_SALES","PAUSED","PAUSED",null),Instant.now()));
        bindingLaunch(owner,account.getId(),campaignId,"product-owned","brand-owned");
        bindingLaunch(owner,foreign.getId(),campaignId,"product-wrong-account","brand-wrong-account");
        bindingLaunch("different-owner",account.getId(),campaignId,"product-wrong-owner","brand-wrong-owner");
        var legacy = MetaCampaignLaunchRequestEntity.create(MetaCampaignLaunchRequestEntity.MetaCampaignLaunchCreation.builder()
                .ownerUserId("different-owner").campaignName("Same name").productId("foreign-legacy")
                .preset(dev.aidropshipping.metaadsexchange.automation.domain.CampaignPreset.TRAFFIC).build());
        legacy.markCompleted(campaignId);
        bindingLegacy.saveAndFlush(legacy);
        var page = bindingReadModel.listCampaigns(account.getId(),owner,null,null,null,PageRequest.of(0,100));
        assertThat(page.getTotalElements()).isEqualTo(1);
        var response = bindingMapper.toResponse(page.getContent().getFirst());
        assertThat(response.businessBinding()).isEqualTo(new MetaCampaignBusinessBinding(
                MetaCampaignBusinessBinding.Status.VERIFIED,"product-owned","brand-owned"));
        assertThat(bindingReadModel.getCampaign(account.getId(),owner,campaignId).businessBinding()).isEqualTo(response.businessBinding());
        assertThatThrownBy(()->bindingReadModel.getCampaign(account.getId(),"different-owner",campaignId)).isInstanceOf(RuntimeException.class);
        assertThat(bindingReadModel.listCampaigns(foreign.getId(),owner,null,null,null,PageRequest.of(0,100)).getContent()).isEmpty();
        bindingLaunch(owner,account.getId(),campaignId,"conflicting-product","brand-owned");
        assertThat(bindingReadModel.getCampaign(account.getId(),owner,campaignId).businessBinding().status())
                .isEqualTo(MetaCampaignBusinessBinding.Status.CONFLICT);
    }
    @Test
    void verifiedCopyAncestrySurvivesOuterFailureAndPropagatesScopedProductBinding() {
        String owner="lineage-"+UUID.randomUUID();
        var account=bindingAccount(owner);var foreign=bindingAccount(owner);
        String source="source-"+UUID.randomUUID(),copy="copy-"+UUID.randomUUID(),descendant="copy-"+UUID.randomUUID();
        var command=new dev.aidropshipping.metaadsexchange.meta.application.MetaAdsCommand("test",owner,"test-lineage",account.getId(),
                dev.aidropshipping.metaadsexchange.meta.application.MetaAdsCommandType.CLONE_WINNER_TO_COUNTRY,
                "test",CampaignPreset.TRAFFIC,null,null,null,null,List.of("DE"),source);
        bindingLaunch(owner,account.getId(),source,"owned-product","owned-brand");
        bindingLaunch(owner,foreign.getId(),source,"foreign-product","foreign-brand");
        bindingLaunch("foreign-owner",account.getId(),source,"foreign-product","foreign-brand");
        var outer=new org.springframework.transaction.support.TransactionTemplate(journalTransactions);
        assertThatThrownBy(()->outer.execute(status->{copyLineage.recordVerifiedCopy(command,copy,source);throw new IllegalStateException("later copy step failed");}))
                .isInstanceOf(IllegalStateException.class);
        copyLineage.recordVerifiedCopy(command,copy,source);
        copyLineage.recordVerifiedCopy(command,descendant,copy);
        bindingCampaigns.saveAndFlush(MetaCampaignEntity.create(account.getMetaAccountId(),
                new MetaCampaignSummary(descendant,"Unrelated display name","OUTCOME_SALES","PAUSED","PAUSED",null),Instant.now()));
        assertThat(bindingReadModel.getCampaign(account.getId(),owner,descendant).businessBinding())
                .isEqualTo(new MetaCampaignBusinessBinding(MetaCampaignBusinessBinding.Status.VERIFIED,"owned-product","owned-brand"));
        assertThat(copyLineage.parents(foreign.getId(),owner,List.of(copy,descendant))).isEmpty();
        assertThat(copyLineage.parents(account.getId(),"foreign-owner",List.of(copy,descendant))).isEmpty();
        assertThatThrownBy(()->copyLineage.recordVerifiedCopy(command,copy,"different-source")).isInstanceOf(IllegalStateException.class);
        assertThat(copyLineage.parents(account.getId(),owner,List.of(copy))).containsEntry(copy,source);
        bindingLaunch(owner,account.getId(),source,"conflicting-product","owned-brand");
        assertThat(bindingReadModel.getCampaign(account.getId(),owner,descendant).businessBinding().status())
                .isEqualTo(MetaCampaignBusinessBinding.Status.CONFLICT);
    }

    private MetaAccountEntity bindingAccount(String owner) {
        return bindingAccounts.saveAndFlush(MetaAccountEntity.create(MetaAccountEntity.MetaAccountCreation.builder()
                .ownerUserId(owner).name("Binding test").metaAccountId("act_"+UUID.randomUUID()).encryptedAccessToken("test-only").build()));
    }
    private void bindingLaunch(String owner, UUID account, String campaign, String product, String brand) {
        var launch = MetaFullLaunchRequestEntity.create(MetaFullLaunchRequestEntity.MetaFullLaunchCreation.builder()
                .ownerUserId(owner).metaAccountId(account).campaignName("Same name").productId(product).brandId(brand).payloadJson("{}").build());
        launch.markCreatedCampaign(campaign);
        bindingLaunches.saveAndFlush(launch);
    }

    @Test
    void liquibaseCreatesCoreAndGrowthTablesOnPostgres() {
        assertThat(tableExists("meta_accounts")).isTrue();
        assertThat(tableExists("meta_webhook_events")).isTrue();
        assertThat(tableExists("meta_webhook_changes")).isTrue();
        assertThat(tableExists("meta_conversions_events")).isTrue();
        assertThat(tableExists("meta_audiences")).isTrue();
        assertThat(tableExists("meta_audience_user_uploads")).isTrue();
        assertThat(columnExists("meta_conversions_events", "event_source_type")).isTrue();
        assertThat(columnExists("meta_conversions_events", "event_source_channel")).isTrue();
        assertThat(columnExists("automation_recommendations", "expansion_country_codes")).isTrue();
    }

    @Test
    void qualitySnapshotScopeUniqueIndexTreatsNullDimensionsAsSameScope() {
        insertQualitySnapshot("00000000-0000-0000-0000-000000000101");

        assertThatThrownBy(() -> insertQualitySnapshot("00000000-0000-0000-0000-000000000102"))
                .isInstanceOf(DataIntegrityViolationException.class);
    }

    @Test
    void cohortScopeUniqueIndexTreatsNullDimensionsAsSameScope() {
        insertCohort("00000000-0000-0000-0000-000000000201");

        assertThatThrownBy(() -> insertCohort("00000000-0000-0000-0000-000000000202"))
                .isInstanceOf(DataIntegrityViolationException.class);
    }

    @Test
    void pendingRecommendationUniqueIndexPreventsDuplicateApprovalWorkForSameSnapshotAction() {
        String snapshotId = "00000000-0000-0000-0000-000000000210";
        insertQualitySnapshot(snapshotId, "2026-06-21");
        insertRecommendation(
                "00000000-0000-0000-0000-000000000211",
                snapshotId,
                "SCALE_WINNER",
                "PENDING_APPROVAL"
        );

        assertThatThrownBy(() -> insertRecommendation(
                "00000000-0000-0000-0000-000000000212",
                snapshotId,
                "SCALE_WINNER",
                "PENDING_APPROVAL"
        )).isInstanceOf(DataIntegrityViolationException.class);
    }

    @Test
    void pendingRecommendationUniqueIndexAllowsHistoricalCompletedRecommendationForSameSnapshotAction() {
        String snapshotId = "00000000-0000-0000-0000-000000000220";
        insertQualitySnapshot(snapshotId, "2026-06-22");
        insertRecommendation(
                "00000000-0000-0000-0000-000000000221",
                snapshotId,
                "SCALE_WINNER",
                "COMPLETED"
        );
        insertRecommendation(
                "00000000-0000-0000-0000-000000000222",
                snapshotId,
                "SCALE_WINNER",
                "PENDING_APPROVAL"
        );

        Integer count = jdbcTemplate.queryForObject("""
                select count(*)
                from automation_recommendations
                where quality_snapshot_id = ?::uuid
                  and action = 'SCALE_WINNER'
                """, Integer.class, snapshotId);
        assertThat(count).isEqualTo(2);
    }

    @Test
    void webhooksGrowthTablePersistsSignedWebhookAuditRows() {
        jdbcTemplate.update("""
                insert into meta_webhook_events (
                    id, object_type, event_payload, signature_sha256, verification_status, received_at
                ) values (
                    '00000000-0000-0000-0000-000000000401'::uuid,
                    'page',
                    '{"object":"page","entry":[]}',
                    'sha256=test',
                    'VERIFIED',
                    now()
                )
                """);

        String status = jdbcTemplate.queryForObject("""
                select verification_status
                from meta_webhook_events
                where id = '00000000-0000-0000-0000-000000000401'::uuid
                """, String.class);
        assertThat(status).isEqualTo("VERIFIED");
    }

    @Test
    void conversionsSentEventIdUniqueIndexPreventsDuplicateSuccessfulSends() {
        insertConversionEvent("00000000-0000-0000-0000-000000000301", "event-dedup-1", "SENT");

        assertThatThrownBy(() -> insertConversionEvent(
                "00000000-0000-0000-0000-000000000302",
                "event-dedup-1",
                "SENT"
        )).isInstanceOf(DataIntegrityViolationException.class);
    }

    @Test
    void conversionsSentEventIdUniqueIndexAllowsFailedRetryAuditRows() {
        insertConversionEvent("00000000-0000-0000-0000-000000000303", "event-retry-1", "SENT");

        insertConversionEvent("00000000-0000-0000-0000-000000000304", "event-retry-1", "FAILED");

        Integer count = jdbcTemplate.queryForObject("""
                select count(*)
                from meta_conversions_events
                where event_id = 'event-retry-1'
                """, Integer.class);
        assertThat(count).isEqualTo(2);
    }

    @Test
    void conversionsSentEventIdUniqueIndexScopesDedupToPixelAndEventName() {
        insertConversionEvent("00000000-0000-0000-0000-000000000305", "event-shared-1", "SENT");
        insertConversionEvent(
                "00000000-0000-0000-0000-000000000306",
                "event-shared-1",
                "SENT",
                "pixel-1",
                "Lead"
        );
        insertConversionEvent(
                "00000000-0000-0000-0000-000000000307",
                "event-shared-1",
                "SENT",
                "pixel-2",
                "Purchase"
        );

        Integer count = jdbcTemplate.queryForObject("""
                select count(*)
                from meta_conversions_events
                where event_id = 'event-shared-1'
                  and status = 'SENT'
                """, Integer.class);
        assertThat(count).isEqualTo(3);
    }

    @Test
    void audienceGrowthTablesPersistCustomLookalikeAndUserUploadAuditRows() {
        insertAudience(
                "00000000-0000-0000-0000-000000000501",
                "aud-custom-1",
                "CUSTOM",
                "CUSTOM",
                null,
                null,
                null
        );
        insertAudience(
                "00000000-0000-0000-0000-000000000502",
                "aud-lookalike-1",
                "LOOKALIKE",
                "LOOKALIKE",
                "aud-custom-1",
                "DE",
                "0.0300"
        );
        jdbcTemplate.update("""
                insert into meta_audience_user_uploads (
                    id, owner_user_id, meta_account_id, meta_audience_id, schema_fields,
                    user_count, response_payload, status, created_at, updated_at
                ) values (
                    '00000000-0000-0000-0000-000000000503'::uuid,
                    'user-1',
                    '27412a67-648b-4aaa-b12d-53d5a195810d'::uuid,
                    'aud-custom-1',
                    'EMAIL,PHONE',
                    2,
                    '{"num_received":2}',
                    'SENT',
                    now(),
                    now()
                )
                """);

        Integer audienceCount = jdbcTemplate.queryForObject("""
                select count(*)
                from meta_audiences
                where owner_user_id = 'user-1'
                  and meta_account_id = '27412a67-648b-4aaa-b12d-53d5a195810d'::uuid
                """, Integer.class);
        Integer uploadCount = jdbcTemplate.queryForObject("""
                select count(*)
                from meta_audience_user_uploads
                where meta_audience_id = 'aud-custom-1'
                  and status = 'SENT'
                """, Integer.class);
        assertThat(audienceCount).isGreaterThanOrEqualTo(2);
        assertThat(uploadCount).isEqualTo(1);
    }

    private void insertQualitySnapshot(String id) {
        insertQualitySnapshot(id, "2026-06-20");
    }

    private void insertQualitySnapshot(String id, String snapshotDate) {
        jdbcTemplate.update("""
                insert into marketing_quality_snapshots (
                    id, owner_user_id, meta_account_id, snapshot_date,
                    meta_campaign_id, meta_adset_id, meta_ad_id, country_code, product_id, brand_id,
                    spend, attributed_revenue, total_revenue, gross_margin_rate, refund_rate, chargeback_rate,
                    purchases, clicks, impressions, support_tickets, delivery_complaints,
                    cash_conversion_cycle_days, created_at, updated_at
                ) values (
                    ?::uuid, 'user-1', '27412a67-648b-4aaa-b12d-53d5a195810d'::uuid, ?::date,
                    null, null, null, 'PL', 'product-1', 'brand-1',
                    100, 200, 220, 0.5, 0.02, 0.001,
                    5, 100, 10000, 0, 0,
                    7, now(), now()
                )
                """, id, snapshotDate);
    }

    private void insertRecommendation(String id, String qualitySnapshotId, String action, String status) {
        jdbcTemplate.update("""
                insert into automation_recommendations (
                    id, owner_user_id, meta_account_id, quality_snapshot_id, action, status, severity,
                    module_name, reason, meta_campaign_id, meta_adset_id, meta_ad_id, country_code,
                    product_id, brand_id, created_at, updated_at
                ) values (
                    ?::uuid,
                    'user-1',
                    '27412a67-648b-4aaa-b12d-53d5a195810d'::uuid,
                    ?::uuid,
                    ?,
                    ?,
                    'MEDIUM',
                    'Scaling rules',
                    'Test recommendation',
                    null,
                    null,
                    null,
                    'PL',
                    'product-1',
                    'brand-1',
                    now(),
                    now()
                )
                """, id, qualitySnapshotId, action, status);
    }

    private void insertCohort(String id) {
        jdbcTemplate.update("""
                insert into marketing_cohorts (
                    id, owner_user_id, meta_account_id, cohort_date,
                    meta_campaign_id, meta_adset_id, country_code, product_id, brand_id,
                    days_since_purchase, orders, repeat_orders, refunded_orders, chargeback_orders,
                    support_tickets, delivery_complaints, revenue, gross_margin, created_at, updated_at
                ) values (
                    ?::uuid, 'user-1', '27412a67-648b-4aaa-b12d-53d5a195810d'::uuid, '2026-06-01',
                    null, null, 'PL', 'product-1', 'brand-1',
                    7, 10, 1, 0, 0,
                    0, 0, 1000, 500, now(), now()
                )
                """, id);
    }

    private void insertConversionEvent(String id, String eventId, String status) {
        insertConversionEvent(id, eventId, status, "pixel-1", "Purchase");
    }

    private void insertConversionEvent(String id, String eventId, String status, String pixelId, String eventName) {
        jdbcTemplate.update("""
                insert into meta_conversions_events (
                    id, owner_user_id, meta_account_id, pixel_id, event_name, event_id,
                    request_payload, response_payload, status, created_at, updated_at
                ) values (
                    ?::uuid, 'user-1', '27412a67-648b-4aaa-b12d-53d5a195810d'::uuid,
                    ?, ?, ?, '{}', '{}', ?, now(), now()
                )
                """, id, pixelId, eventName, eventId, status);
    }

    private void insertAudience(String id, String metaAudienceId, String audienceType, String subtype,
                                String sourceAudienceId, String country, String ratio) {
        jdbcTemplate.update("""
                insert into meta_audiences (
                    id, owner_user_id, meta_account_id, meta_audience_id, name, audience_type, subtype,
                    source_audience_id, country, ratio, retention_days, status, request_payload,
                    response_payload, created_at, updated_at
                ) values (
                    ?::uuid,
                    'user-1',
                    '27412a67-648b-4aaa-b12d-53d5a195810d'::uuid,
                    ?,
                    ?,
                    ?,
                    ?,
                    ?,
                    ?,
                    ?::numeric,
                    180,
                    'SENT',
                    '{}',
                    '{}',
                    now(),
                    now()
                )
                """, id, metaAudienceId, metaAudienceId, audienceType, subtype, sourceAudienceId, country, ratio);
    }

    private boolean tableExists(String tableName) {
        Integer count = jdbcTemplate.queryForObject("""
                select count(*)
                from information_schema.tables
                where table_schema = 'public'
                  and table_name = ?
                """, Integer.class, tableName);
        return count != null && count == 1;
    }

    private boolean columnExists(String tableName, String columnName) {
        Integer count = jdbcTemplate.queryForObject("""
                select count(*)
                from information_schema.columns
                where table_schema = 'public'
                  and table_name = ?
                  and column_name = ?
                """, Integer.class, tableName, columnName);
        return count != null && count == 1;
    }
}
