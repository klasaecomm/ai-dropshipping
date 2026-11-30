package dev.aidropshipping.metaadsexchange.meta.application;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.*;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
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
import dev.aidropshipping.metaadsexchange.automation.domain.CampaignPreset;
import dev.aidropshipping.metaadsexchange.meta.persistence.*;
import dev.aidropshipping.metaadsexchange.web.dto.*;
import java.util.*;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;
import static org.mockito.ArgumentMatchers.*;

@SpringBootTest(properties={"app.meta.write-enabled=false","app.meta.account-health-check.enabled=false","app.meta.campaign-refresh-enabled=false","app.automation.execution-recovery.enabled=false"})
@Testcontainers(disabledWithoutDocker=true)
class MetaPartialLaunchResolutionIT {
    @Container static final PostgreSQLContainer<?> DB=new PostgreSQLContainer<>("postgres:16-alpine").withDatabaseName("partial").withUsername("partial").withPassword("partial");
    @Container static final RabbitMQContainer MQ=new RabbitMQContainer("rabbitmq:3.13-management-alpine");
    @DynamicPropertySource static void properties(DynamicPropertyRegistry r) {
        r.add("spring.datasource.url",DB::getJdbcUrl);r.add("spring.datasource.username",DB::getUsername);r.add("spring.datasource.password",DB::getPassword);r.add("spring.datasource.driver-class-name",()->"org.postgresql.Driver");
        r.add("spring.rabbitmq.host",MQ::getHost);r.add("spring.rabbitmq.port",MQ::getAmqpPort);r.add("spring.rabbitmq.username",MQ::getAdminUsername);r.add("spring.rabbitmq.password",MQ::getAdminPassword);r.add("spring.liquibase.contexts",()->"app");
    }
    @Autowired MetaPartialLaunchResolutionService resolution;
    @Autowired MetaPartialLaunchStore store;
    @Autowired MetaFullLaunchRequestRepository launches;
    @Autowired MetaAccountRepository accounts;
    @org.springframework.test.context.bean.override.mockito.MockitoSpyBean MetaFullLaunchService launchService;
    @Autowired MetaLaunchRecoveryService recovery;
    @Autowired MetaOperationJournal journal;
    @Autowired JdbcTemplate jdbc;
    @Autowired ObjectMapper json;
    @MockitoBean MetaGraphApiClient graph;
    @MockitoBean MetaTokenEncryptionService encryption;
    @MockitoBean MetaAccountCampaignManagementService provider;
    MetaAccountEntity account;
    MetaFullLaunchRequestEntity launch;
    UUID step;
    String response;

    @BeforeEach void setup() throws Exception {
        account=accounts.save(MetaAccountEntity.create(MetaAccountEntity.MetaAccountCreation.builder().ownerUserId("partial-"+UUID.randomUUID())
                .name("Fixture").metaAccountId("123456").encryptedAccessToken("fixture").pageId("654321").build()));
        var payload=new MetaFullLaunchRequest("Fixture campaign",null,null,null,CampaignPreset.TRAFFIC,List.of(),List.of(),List.of());
        launch=MetaFullLaunchRequestEntity.create(MetaFullLaunchRequestEntity.MetaFullLaunchCreation.builder().ownerUserId(account.getOwnerUserId()).metaAccountId(account.getId())
                .executionMetaAccountId(account.getMetaAccountId()).executionConfigurationJson(MetaLaunchConfiguration.describe(account))
                .executionCredentialFingerprint(MetaLaunchConfiguration.credentialFingerprint(account)).campaignName(payload.name()).preset(payload.preset())
                .payloadJson(json.writeValueAsString(payload)).build());
        launch.markFailed(MetaLaunchStep.CREATE_CAMPAIGN,"Fixture lost provider response");launch=launches.save(launch);
        var input=Map.of("metaAccountId",account.getMetaAccountId(),"launchPayload",launch.getPayloadJson(),"input",Map.of("name","Fixture campaign"));
        assertThatThrownBy(()->journal.performFullLaunch(account.getOwnerUserId(),account.getId(),launch.getId(),"campaign","FULL_LAUNCH_CAMPAIGN_CREATE",input,()->{throw new IllegalStateException("lost response");})).isInstanceOf(IllegalStateException.class);
        step=journal.list(account.getId(),account.getOwnerUserId(),"full-launch:"+launch.getId()).getFirst().id();
        response="{\"id\":\"1001\",\"account_id\":\"123456\",\"name\":\"Fixture campaign\",\"objective\":\"OUTCOME_TRAFFIC\",\"status\":\"PAUSED\"}";
        when(encryption.decrypt("fixture")).thenReturn("local-fixture-only");
        when(graph.getWithLocalWait(any(),anyString(),anyString(),anyString(),anyMap())).thenAnswer(call->response);
        when(provider.getCampaign(account.getId(),account.getOwnerUserId(),"1001")).thenReturn(new MetaManagedCampaignSummary("1001","Fixture campaign","OUTCOME_TRAFFIC","PAUSED","PAUSED",null,null,null,null,null));
        when(provider.listCampaignAdSets(any(),anyString(),anyString())).thenReturn(List.of());
        when(provider.listCampaignAds(any(),anyString(),anyString())).thenReturn(List.of());
    }
    MetaPartialLaunchResolutionService.Prepared prepare() {return resolution.prepare(account.getId(),account.getOwnerUserId(),launch.getId(),new MetaPartialLaunchResolutionService.Selection("BIND_EXISTING_OBJECT",step,"1001"));}
    MetaPartialLaunchResolutionService.Decision accept(MetaPartialLaunchResolutionService.Prepared prepared) {return resolution.accept(account.getId(),account.getOwnerUserId(),launch.getId(),new MetaPartialLaunchResolutionService.Acceptance(prepared.reviewId(),"Potwierdzam obiekt tej konkretnej próby.",true));}

    MetaPartialLaunchResolutionService.Prepared stoppedAdReview() throws Exception {
        accept(prepare());
        var ad=new MetaFullLaunchAdRequest("Ad","Set","Creative");
        String payload=json.writeValueAsString(new MetaFullLaunchRequest("Fixture campaign",null,null,null,CampaignPreset.TRAFFIC,List.of(),List.of(),List.of(ad)));
        jdbc.update("update meta_full_launch_requests set payload_json=?,meta_ad_set_ids_json=?,meta_creative_ids_json=?,current_step='CREATE_ADS' where id=?",payload,"{\"Set\":\"200\"}","{\"Creative\":\"300\"}",launch.getId());
        var input=Map.of("metaAccountId",account.getMetaAccountId(),"launchPayload",payload,"input",Map.of("request",ad,"adSetId","200","creativeId","300"));
        assertThatThrownBy(()->journal.performFullLaunch(account.getOwnerUserId(),account.getId(),launch.getId(),"ad:0","FULL_LAUNCH_AD_CREATE",input,()->{throw new IllegalStateException("lost response");})).isInstanceOf(IllegalStateException.class);
        jdbc.update("update meta_operation_steps set updated_at=CURRENT_TIMESTAMP-INTERVAL '1 hour' where idempotency_key=? and step_key='ad:0'","full-launch:"+launch.getId());
        when(provider.listCampaignAdSets(account.getId(),account.getOwnerUserId(),"1001")).thenReturn(List.of(new MetaAdSetSummary("200","1001","Set","PAUSED","PAUSED",null,null,null,null)));
        return resolution.prepare(account.getId(),account.getOwnerUserId(),launch.getId(),new MetaPartialLaunchResolutionService.Selection("CLOSE_PARTIAL",null,null));
    }
    @Test void abandonedAdKeepsUncertaintyAndPermanentlyFencesOldExecution() throws Exception {
        var review=stoppedAdReview();var decision=accept(review);assertThat(accept(review)).isEqualTo(decision);
        var row=launches.findById(launch.getId()).orElseThrow();assertThat(row.getStatus()).isEqualTo(MetaRequestStatus.FAILED);assertThat(row.isClosedAfterReview()).isTrue();
        assertThat(journal.list(account.getId(),account.getOwnerUserId(),"full-launch:"+launch.getId()).stream().filter(s->s.stepKey().equals("ad:0")).findFirst().orElseThrow().status()).isEqualTo("UNCERTAIN");
        assertThat(recovery.inspect(account.getId(),account.getOwnerUserId(),launch.getId()).canStartNew()).isTrue();
        assertThatThrownBy(()->launchService.retryAsync(account.getId(),launch.getId(),account.getOwnerUserId())).isInstanceOf(IllegalStateException.class);
        assertThat(launchService.executeAccepted(launch.getId()).getStatus()).isEqualTo(MetaRequestStatus.FAILED);
        verify(graph,never()).post(any(),anyString(),anyString(),anyString(),anyMap());
    }
    @Test void abandonedAdRequiresFreshPausedHierarchyAtAcceptance() throws Exception {
        var review=stoppedAdReview();
        when(provider.listCampaignAdSets(account.getId(),account.getOwnerUserId(),"1001")).thenReturn(List.of(new MetaAdSetSummary("200","1001","Set","ACTIVE","ACTIVE",null,null,null,null)));
        assertThatThrownBy(()->accept(review)).isInstanceOf(IllegalStateException.class);
        assertThat(launches.findById(launch.getId()).orElseThrow().isClosedAfterReview()).isFalse();
    }

    @Test void bindingRestoresReceiptAndRepeatedDecisionDoesNotCreateAgain() {
        var review=prepare();var decision=accept(review);assertThat(accept(review)).isEqualTo(decision);
        var row=launches.findById(launch.getId()).orElseThrow();assertThat(row.getMetaCampaignId()).isEqualTo("1001");assertThat(row.getStatus()).isEqualTo(MetaRequestStatus.FAILED);
        assertThat(store.step(account.getId(),account.getOwnerUserId(),launch.getId(),step).status()).isEqualTo("COMPLETED");
        assertThat(resolution.history(account.getId(),account.getOwnerUserId(),launch.getId())).hasSize(1);
        assertThat(row.getErrorMessage()).isEqualTo("Fixture lost provider response");
        verify(graph,times(2)).getWithLocalWait(any(),anyString(),eq("/1001"),anyString(),anyMap());
        verify(graph,never()).post(any(),anyString(),anyString(),anyString(),anyMap());
        assertThatThrownBy(()->resolution.accept(account.getId(),account.getOwnerUserId(),launch.getId(),new MetaPartialLaunchResolutionService.Acceptance(review.reviewId(),"Inna decyzja z innym uzasadnieniem.",true))).isInstanceOf(IllegalStateException.class);
    }
    @ParameterizedTest @ValueSource(strings={"account_id","name","objective","status","id"})
    void wrongIdentityOrContentNeverBinds(String field) throws Exception {
        var data=json.readTree(response);((com.fasterxml.jackson.databind.node.ObjectNode)data).put(field,"wrong");response=data.toString();
        assertThatThrownBy(this::prepare).isInstanceOf(IllegalStateException.class);
        assertThat(store.step(account.getId(),account.getOwnerUserId(),launch.getId(),step).status()).isEqualTo("UNCERTAIN");
        assertThat(resolution.history(account.getId(),account.getOwnerUserId(),launch.getId())).isEmpty();
    }
    @Test void changedProviderAfterPrepareRequiresNewReview() {
        var review=prepare();response=response.replace("PAUSED","ACTIVE");assertThatThrownBy(()->accept(review)).isInstanceOf(IllegalStateException.class);
        assertThat(resolution.history(account.getId(),account.getOwnerUserId(),launch.getId())).isEmpty();
    }
    @Test void changedLaunchAndChangedStepBothFenceTheDecision() {
        final var review=prepare();jdbc.update("update meta_full_launch_requests set error_message='new observation' where id=?",launch.getId());
        assertThatThrownBy(()->accept(review)).isInstanceOf(IllegalStateException.class);
        var latest=prepare();jdbc.update("update meta_operation_steps set last_error='new evidence' where id=?",step);
        assertThatThrownBy(()->accept(latest)).isInstanceOf(IllegalStateException.class);
    }
    @Test void unknownCreationCannotBeClosedAndMalformedHashCannotBeBound() {
        assertThatThrownBy(()->resolution.prepare(account.getId(),account.getOwnerUserId(),launch.getId(),new MetaPartialLaunchResolutionService.Selection("CLOSE_PARTIAL",null,null))).isInstanceOf(IllegalStateException.class);
        jdbc.update("update meta_operation_steps set request_hash='corrupt' where id=?",step);
        assertThatThrownBy(this::prepare).isInstanceOf(IllegalStateException.class);verifyNoInteractions(graph);
    }
    @Test void ownerAndOriginalPhysicalAccountAreRequired() {
        assertThatThrownBy(()->resolution.prepare(account.getId(),"another-owner",launch.getId(),new MetaPartialLaunchResolutionService.Selection("BIND_EXISTING_OBJECT",step,"1001"))).isInstanceOf(MetaResourceNotFoundException.class);
        jdbc.update("update meta_accounts set meta_account_id='999' where id=?",account.getId());
        assertThatThrownBy(this::prepare).isInstanceOf(IllegalStateException.class);verifyNoInteractions(graph);
    }
    @Test void pausedResolvedPartialCanCloseButCannotRetryOrAcceptAsCompleted() {
        accept(prepare());var review=resolution.prepare(account.getId(),account.getOwnerUserId(),launch.getId(),new MetaPartialLaunchResolutionService.Selection("CLOSE_PARTIAL",null,null));
        accept(review);var row=launches.findById(launch.getId()).orElseThrow();assertThat(row.isClosedAfterReview()).isTrue();assertThat(row.getStatus()).isEqualTo(MetaRequestStatus.FAILED);
        var inspection=recovery.inspect(account.getId(),account.getOwnerUserId(),launch.getId());assertThat(inspection.closedAfterReview()).isTrue();assertThat(inspection.retryAllowed()).isFalse();assertThat(inspection.canStartNew()).isTrue();
        assertThatThrownBy(()->launchService.retryAsync(account.getId(),launch.getId(),account.getOwnerUserId())).isInstanceOf(IllegalStateException.class);
        assertThat(launchService.executeAccepted(launch.getId()).getStatus()).isEqualTo(MetaRequestStatus.FAILED);
    }
    @Test void databaseTimestampRoundingDoesNotInvalidateUnchangedReview() {
        accept(prepare());
        doAnswer(call->{
            call.callRealMethod();
            org.springframework.test.util.ReflectionTestUtils.setField((Object)call.getArgument(0),"updatedAt",
                    java.time.Instant.now().truncatedTo(java.time.temporal.ChronoUnit.SECONDS).plusNanos(123456789));
            return null;
        }).when(launchService).restoreCreationReceipts(any(),any());
        var review=resolution.prepare(account.getId(),account.getOwnerUserId(),launch.getId(),new MetaPartialLaunchResolutionService.Selection("CLOSE_PARTIAL",null,null));
        accept(review);
        assertThat(launches.findById(launch.getId()).orElseThrow().isClosedAfterReview()).isTrue();
    }
    @Test void activeOrUnrecordedHierarchyCannotBeClosed() throws Exception {
        accept(prepare());when(provider.getCampaign(account.getId(),account.getOwnerUserId(),"1001")).thenReturn(new MetaManagedCampaignSummary("1001","Fixture campaign","OUTCOME_TRAFFIC","ACTIVE","ACTIVE",null,null,null,null,null));
        assertThatThrownBy(()->resolution.prepare(account.getId(),account.getOwnerUserId(),launch.getId(),new MetaPartialLaunchResolutionService.Selection("CLOSE_PARTIAL",null,null))).isInstanceOf(IllegalStateException.class);
    }
    @Test void expiredReviewAndDuplicateObjectNeverCommitDecision() {
        var review=prepare();
        jdbc.update("update meta_partial_launch_reviews set review_json=jsonb_set(review_json::jsonb,'{expiresAt}',to_jsonb('2000-01-01T00:00:00Z'::text))::text where id=?",review.reviewId());
        assertThatThrownBy(()->accept(review)).isInstanceOf(IllegalStateException.class);
        var another=MetaFullLaunchRequestEntity.create(MetaFullLaunchRequestEntity.MetaFullLaunchCreation.builder().ownerUserId(account.getOwnerUserId()).metaAccountId(account.getId()).campaignName("Earlier campaign").payloadJson(launch.getPayloadJson()).build());
        another.markCreatedCampaign("1001");launches.save(another);
        var second=prepare();assertThatThrownBy(()->accept(second)).isInstanceOf(IllegalStateException.class);
        assertThat(resolution.history(account.getId(),account.getOwnerUserId(),launch.getId())).isEmpty();
        assertThat(store.step(account.getId(),account.getOwnerUserId(),launch.getId(),step).status()).isEqualTo("UNCERTAIN");
    }
    @Test void decisionAndReceiptAreAtomicWhenTheReceiptUpdateFails() {
        var review=prepare();
        jdbc.execute("CREATE FUNCTION fixture_fail_partial_receipt() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.id='"+step+"' AND NEW.status='COMPLETED' THEN RAISE EXCEPTION 'fixture lost commit'; END IF; RETURN NEW; END $$");
        jdbc.execute("CREATE TRIGGER fixture_partial_receipt BEFORE UPDATE ON meta_operation_steps FOR EACH ROW EXECUTE FUNCTION fixture_fail_partial_receipt()");
        try {assertThatThrownBy(()->accept(review)).isInstanceOf(RuntimeException.class);}
        finally {jdbc.execute("DROP TRIGGER fixture_partial_receipt ON meta_operation_steps");jdbc.execute("DROP FUNCTION fixture_fail_partial_receipt()");}
        assertThat(resolution.history(account.getId(),account.getOwnerUserId(),launch.getId())).isEmpty();
        assertThat(store.step(account.getId(),account.getOwnerUserId(),launch.getId(),step).status()).isEqualTo("UNCERTAIN");
        accept(review);assertThat(resolution.history(account.getId(),account.getOwnerUserId(),launch.getId())).hasSize(1);
    }

}
