package dev.aidropshipping.metaadsexchange.automation.application;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.containers.RabbitMQContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import dev.aidropshipping.metaadsexchange.automation.domain.RuleAction;
import dev.aidropshipping.metaadsexchange.automation.persistence.*;
import dev.aidropshipping.metaadsexchange.meta.application.*;
import dev.aidropshipping.metaadsexchange.meta.persistence.*;
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicReference;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;
import static org.mockito.ArgumentMatchers.*;

@SpringBootTest(properties={"app.meta.write-enabled=false","app.meta.account-health-check.enabled=false","app.meta.campaign-refresh-enabled=false","app.automation.execution-recovery.enabled=false"})
@Testcontainers(disabledWithoutDocker=true)
class AutomationExecutionRecoveryIT {
    @Container static final PostgreSQLContainer<?> DB=new PostgreSQLContainer<>("postgres:16-alpine").withDatabaseName("recovery").withUsername("recovery").withPassword("recovery");
    @Container static final RabbitMQContainer MQ=new RabbitMQContainer("rabbitmq:3.13-management-alpine");
    @DynamicPropertySource static void properties(DynamicPropertyRegistry r) {
        r.add("spring.datasource.url",DB::getJdbcUrl);r.add("spring.datasource.username",DB::getUsername);r.add("spring.datasource.password",DB::getPassword);r.add("spring.datasource.driver-class-name",()->"org.postgresql.Driver");
        r.add("spring.rabbitmq.host",MQ::getHost);r.add("spring.rabbitmq.port",MQ::getAmqpPort);r.add("spring.rabbitmq.username",MQ::getAdminUsername);r.add("spring.rabbitmq.password",MQ::getAdminPassword);r.add("spring.liquibase.contexts",()->"app");
    }
    @Autowired AutomationRecommendationService approvals;
    @Autowired AutomationExecutionRecoveryService recovery;
    @Autowired AutomationRecommendationRepository recommendations;
    @Autowired AutomationActionExecutionRepository executions;
    @Autowired MetaAccountRepository accounts;
    @Autowired JdbcTemplate jdbc;
    @Autowired ObjectMapper json;
    @MockitoBean MetaAdManagementService management;
    @MockitoBean MetaAccountCampaignManagementService provider;
    MetaAccountEntity account;
    AutomationRecommendationEntity recommendation;
    AutomationActionExecutionEntity execution;
    MetaAdsCommand command;
    AtomicReference<String> observed;

    @BeforeEach void setup() throws Exception {
        account=accounts.save(MetaAccountEntity.create(MetaAccountEntity.MetaAccountCreation.builder()
                .ownerUserId("fixture-"+UUID.randomUUID()).name("Fixture").metaAccountId("123456").encryptedAccessToken("local-fixture").build()));
        recommendation=AutomationRecommendationEntity.create(AutomationRecommendationEntity.AutomationRecommendationCreation.builder()
                .ownerUserId(account.getOwnerUserId()).metaAccountId(account.getId()).action(RuleAction.PAUSE_AD_SET)
                .severity(AutomationSeverity.HIGH).moduleName("Fixture").reason("Fixture pause").metaCampaignId("campaign").metaAdsetId("set").build());
        recommendation.approve(account.getOwnerUserId());recommendation.markExecuting();recommendation=recommendations.save(recommendation);
        String key="recovery-"+UUID.randomUUID();command=new MetaAdsCommand("fixture",account.getOwnerUserId(),key,account.getId(),MetaAdsCommandType.PAUSE_ADSET,null,null,"set",null,null,null,List.of(),"campaign",null);
        execution=AutomationActionExecutionEntity.start(recommendation,key,"{}");execution.recordCommand(json.writeValueAsString(command));execution.pinExecutionAccount(account.getMetaAccountId());execution=executions.save(execution);
        jdbc.update("update automation_action_executions set updated_at=CURRENT_TIMESTAMP - INTERVAL '16 minutes' where id=?",execution.getId());
        observed=new AtomicReference<>("ACTIVE");
        when(provider.getAdSet(account.getId(),account.getOwnerUserId(),"set")).thenAnswer(call->new MetaAdSetSummary("set","campaign","Fixture",observed.get(),observed.get(),"5000",null,null,null));
        when(management.execute(any())).thenAnswer(call->{observed.set("PAUSED");return MetaAdManagementResult.completed("paused","set");});
    }
    AutomationRecommendationService.ApprovalClaim claim() {return new AutomationRecommendationService.ApprovalClaim(recommendation,execution,command,false);}
    AutomationExecutionRecoveryService.Result recover() {return recovery.recover(account.getId(),account.getOwnerUserId(),recommendation.getId(),null);}

    @Test void lostCommitAfterProviderEffectIsRecoveredFromPostgresWithoutSecondDispatch() {
        jdbc.execute("CREATE FUNCTION fixture_fail_execution_receipt() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.id='"+execution.getId()+"' AND NEW.status='COMPLETED' THEN RAISE EXCEPTION 'fixture lost commit'; END IF; RETURN NEW; END $$");
        jdbc.execute("CREATE TRIGGER fixture_execution_receipt BEFORE UPDATE ON automation_action_executions FOR EACH ROW EXECUTE FUNCTION fixture_fail_execution_receipt()");
        try { assertThatThrownBy(()->approvals.dispatchClaim(claim())).isInstanceOf(RuntimeException.class); }
        finally {jdbc.execute("DROP TRIGGER fixture_execution_receipt ON automation_action_executions");jdbc.execute("DROP FUNCTION fixture_fail_execution_receipt()");}
        assertThat(executions.findById(execution.getId()).orElseThrow().getStatus()).isEqualTo(AutomationActionExecutionStatus.EXECUTING);
        assertThat(observed.get()).isEqualTo("PAUSED");
        assertThat(recover().status()).isEqualTo("COMPLETED");
        assertThat(approvals.dispatchClaim(claim()).getStatus()).isEqualTo(AutomationActionExecutionStatus.COMPLETED);
        verify(management,times(1)).execute(command);
        assertThat(executions.findById(execution.getId()).orElseThrow().getRecoveryEvidenceJson()).contains("Bieżący stan");
        assertThat(recommendations.findById(recommendation.getId()).orElseThrow().getStatus()).isEqualTo(AutomationRecommendationStatus.COMPLETED);
    }
    @Test void recoveryBeforeDispatchFencesALateWorkerAndRecordsExplicitClosure() {
        var report=recover();assertThat(report.status()).isEqualTo("UNCERTAIN");
        var closure=new AutomationExecutionRecoveryService.Closure(report.evidence().fingerprint(),"Akceptuję odczytany stan; zamykam tę próbę.",true);
        assertThat(recovery.recover(account.getId(),account.getOwnerUserId(),recommendation.getId(),closure).status()).isEqualTo("FAILED");
        assertThat(approvals.dispatchClaim(claim()).getStatus()).isEqualTo(AutomationActionExecutionStatus.FAILED);
        verifyNoInteractions(management);assertThat(observed.get()).isEqualTo("ACTIVE");
        assertThat(recovery.recover(account.getId(),account.getOwnerUserId(),recommendation.getId(),closure).status()).isEqualTo("FAILED");
    }
    @Test void concurrentRecoveryWaitsUntilAnInFlightDispatchFinishes() throws Exception {
        var entered=new CountDownLatch(1);var release=new CountDownLatch(1);
        doAnswer(call->{entered.countDown();if(!release.await(5,TimeUnit.SECONDS))throw new IllegalStateException("fixture timeout");observed.set("PAUSED");return MetaAdManagementResult.completed("paused","set");}).when(management).execute(any());
        try(var pool=Executors.newVirtualThreadPerTaskExecutor()) {
            var dispatch=pool.submit(()->approvals.dispatchClaim(claim()));assertThat(entered.await(5,TimeUnit.SECONDS)).isTrue();
            var read=pool.submit(this::recover);
            assertThatThrownBy(()->read.get(100,TimeUnit.MILLISECONDS)).isInstanceOf(TimeoutException.class);
            verifyNoInteractions(provider);
            release.countDown();assertThat(dispatch.get(5,TimeUnit.SECONDS).getStatus()).isEqualTo(AutomationActionExecutionStatus.COMPLETED);
            assertThat(read.get(5,TimeUnit.SECONDS).status()).isEqualTo("COMPLETED");verify(management,times(1)).execute(command);
        } finally {release.countDown();}
    }
}
