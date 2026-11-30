package dev.aidropshipping.metaadsexchange.meta.application;

import com.facebook.ads.sdk.*;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.sun.net.httpserver.HttpServer;
import org.junit.jupiter.api.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.containers.RabbitMQContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import dev.aidropshipping.metaadsexchange.automation.domain.CampaignPreset;
import dev.aidropshipping.metaadsexchange.meta.domain.*;
import dev.aidropshipping.metaadsexchange.meta.persistence.*;
import dev.aidropshipping.metaadsexchange.web.dto.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicInteger;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;
import static org.mockito.ArgumentMatchers.*;

@SpringBootTest(properties={"app.meta.write-enabled=true","app.meta.account-health-check.enabled=false","app.meta.campaign-refresh-enabled=false","app.meta.rate-limit.enabled=false"})
@Testcontainers(disabledWithoutDocker=true)
class MetaFullLaunchDurabilityIT {
    @Container static final PostgreSQLContainer<?> POSTGRES=new PostgreSQLContainer<>("postgres:16-alpine").withDatabaseName("launch").withUsername("launch").withPassword("launch");
    @Container static final RabbitMQContainer RABBIT=new RabbitMQContainer("rabbitmq:3.13-management-alpine");
    @DynamicPropertySource static void properties(DynamicPropertyRegistry r) {
        r.add("spring.datasource.url",POSTGRES::getJdbcUrl);r.add("spring.datasource.username",POSTGRES::getUsername);r.add("spring.datasource.password",POSTGRES::getPassword);r.add("spring.datasource.driver-class-name",()->"org.postgresql.Driver");
        r.add("spring.rabbitmq.host",RABBIT::getHost);r.add("spring.rabbitmq.port",RABBIT::getAmqpPort);r.add("spring.rabbitmq.username",RABBIT::getAdminUsername);r.add("spring.rabbitmq.password",RABBIT::getAdminPassword);r.add("spring.liquibase.contexts",()->"app");
    }
    @Autowired MetaLaunchTransactions transactions;
    @Autowired MetaLaunchRecoveryService recovery;
    @MockitoSpyBean MetaLaunchVerificationService verification;
    @Autowired MetaLaunchResolutionService resolution;
    @MockitoSpyBean java.time.Clock resolutionClock;
    @MockitoSpyBean MetaFullLaunchJournal journal;
    @Autowired MetaLibraryAssetImportService libraryImports;
    @Autowired MetaFullLaunchStatusService statuses;
    @Autowired MetaOperationJournal operations;
    @MockitoSpyBean MetaFullLaunchRequestRepository requests;
    @Autowired MetaAccountRepository accounts;
    @Autowired MetaAssetRepository assets;
    @Autowired JdbcTemplate jdbc;
    @Autowired ObjectMapper mapper;
    @MockitoSpyBean MetaFullLaunchService service;
    @MockitoBean MetaAccountService accountService;
    @MockitoBean MetaApiContextFactory factory;
    @MockitoBean MetaCreativeService creativeService;
    @MockitoBean CreativeLibrarySourceClient librarySource;
    @MockitoBean MetaTokenEncryptionService encryption;
    @MockitoBean MetaGraphApiClient graph;
    @MockitoSpyBean dev.aidropshipping.metaadsexchange.config.meta.MetaBusinessSdkProperties sdkProperties;
    HttpServer server;
    MetaAccountEntity account;
    MetaAssetEntity asset;
    final List<String> writes=new CopyOnWriteArrayList<>();
    volatile boolean failSecondSet;
    volatile boolean rejectAdPagePermission;
    final Map<String,String> remoteStatuses = new ConcurrentHashMap<>();
    volatile String failStatusTarget;
    volatile boolean failPause;
    volatile boolean ignoreStatusUpdate;
    volatile String wrongStatusAccount;
    volatile boolean verificationRead;
    volatile String observedCreativeId;
    volatile String observedStatus;
    final AtomicInteger setCalls=new AtomicInteger();
    volatile CountDownLatch entered,release;

    static javax.net.ssl.SSLContext tls;
    static javax.net.ssl.SSLSocketFactory originalTls;
    @BeforeAll static void localTls() throws Exception {
        var directory=java.nio.file.Files.createTempDirectory("meta-fixture-tls-");var key=directory.resolve("fixture.p12");
        try {
            var command=new ProcessBuilder(java.nio.file.Path.of(System.getProperty("java.home"),"bin","keytool").toString(),"-genkeypair","-alias","fixture","-keystore",key.toString(),"-storepass","fixture-pass","-keyalg","RSA","-dname","CN=127.0.0.1","-validity","1","-ext","SAN=ip:127.0.0.1","-noprompt").redirectErrorStream(true).start();
            command.getInputStream().readAllBytes();assertThat(command.waitFor()).isZero();
            var store=java.security.KeyStore.getInstance("PKCS12");try(var input=java.nio.file.Files.newInputStream(key)){store.load(input,"fixture-pass".toCharArray());}
            var keys=javax.net.ssl.KeyManagerFactory.getInstance(javax.net.ssl.KeyManagerFactory.getDefaultAlgorithm());keys.init(store,"fixture-pass".toCharArray());
            var trust=javax.net.ssl.TrustManagerFactory.getInstance(javax.net.ssl.TrustManagerFactory.getDefaultAlgorithm());trust.init(store);
            tls=javax.net.ssl.SSLContext.getInstance("TLS");tls.init(keys.getKeyManagers(),trust.getTrustManagers(),null);
            originalTls=javax.net.ssl.HttpsURLConnection.getDefaultSSLSocketFactory();javax.net.ssl.HttpsURLConnection.setDefaultSSLSocketFactory(tls.getSocketFactory());
        } finally {java.nio.file.Files.deleteIfExists(key);java.nio.file.Files.deleteIfExists(directory);}
    }
    @AfterAll static void restoreTls(){if(originalTls!=null)javax.net.ssl.HttpsURLConnection.setDefaultSSLSocketFactory(originalTls);}

    @BeforeEach void setup() throws Exception {
        remoteStatuses.clear();failStatusTarget=null;failPause=false;ignoreStatusUpdate=false;wrongStatusAccount=null;
        writes.clear();setCalls.set(0);failSecondSet=false;rejectAdPagePermission=false;verificationRead=false;observedCreativeId="3001";observedStatus="PAUSED";entered=null;release=null;
        account=accounts.save(MetaAccountEntity.create(MetaAccountEntity.MetaAccountCreation.builder().ownerUserId("fixture-owner-"+UUID.randomUUID()).name("QA").metaAccountId("123456").pageId("654321").currency("PLN").encryptedAccessToken("fixture").build()));
        when(encryption.decrypt("fixture")).thenReturn("fixture-token");
        doReturn("{\"data\":[{\"id\":\"654321\"}]}").when(graph).get(eq("/act_123456/promote_pages"),eq("fixture-token"),anyMap(),any(java.time.Duration.class));
        asset=MetaAssetEntity.create(MetaAssetEntity.MetaAssetCreation.builder().ownerUserId(account.getOwnerUserId()).metaAccountId(account.getId()).storagePath("fixture.jpg").type(MetaAssetType.IMAGE).build());asset.markUploaded("fixture-hash",null);asset=assets.save(asset);
        var https=com.sun.net.httpserver.HttpsServer.create(new InetSocketAddress("127.0.0.1",0),0);https.setHttpsConfigurator(new com.sun.net.httpserver.HttpsConfigurator(tls));server=https;server.setExecutor(Executors.newVirtualThreadPerTaskExecutor());
        server.createContext("/",exchange->{
            String path=exchange.getRequestURI().getPath();String body=new String(exchange.getRequestBody().readAllBytes(),StandardCharsets.UTF_8);
            if(verificationRead) {
                writes.add(exchange.getRequestMethod()+" "+path);
                String data=path.endsWith("/adsets")?"{\"data\":[{\"id\":\"2001\",\"campaign_id\":\"1001\",\"account_id\":\"123456\",\"name\":\"PL\",\"status\":\"PAUSED\",\"effective_status\":\"PAUSED\"},{\"id\":\"2002\",\"campaign_id\":\"1001\",\"account_id\":\"123456\",\"name\":\"DE\",\"status\":\"PAUSED\",\"effective_status\":\"PAUSED\"}]}"
                    :path.endsWith("/ads")?"{\"data\":[{\"id\":\"4001\",\"campaign_id\":\"1001\",\"adset_id\":\"2001\",\"account_id\":\"123456\",\"name\":\"Ad\",\"status\":\"PAUSED\",\"effective_status\":\"PAUSED\",\"creative\":{\"id\":\"3001\"}}]}"
                    :"{\"id\":\"1001\",\"account_id\":\"123456\",\"name\":\"Fixture campaign\",\"status\":\"PAUSED\",\"effective_status\":\"PAUSED\"}";
                data=data.replace("\"3001\"","\""+observedCreativeId+"\"").replace("\"PAUSED\"","\""+observedStatus+"\"");
                byte[] response=data.getBytes(StandardCharsets.UTF_8);exchange.getResponseHeaders().set("Content-Type","application/json");exchange.sendResponseHeaders(200,response.length);exchange.getResponseBody().write(response);exchange.close();return;
            }
            String objectId=path.replaceAll("/$", "");objectId=objectId.substring(objectId.lastIndexOf('/')+1);
            if (exchange.getRequestMethod().equals("GET")) {
                byte[] response=("{\"id\":\""+objectId+"\",\"account_id\":\""+(wrongStatusAccount==null?"123456":wrongStatusAccount)+"\",\"status\":\""+remoteStatuses.getOrDefault(objectId,"PAUSED")+"\"}").getBytes(StandardCharsets.UTF_8);
                exchange.getResponseHeaders().set("Content-Type","application/json");exchange.sendResponseHeaders(200,response.length);exchange.getResponseBody().write(response);exchange.close();return;
            }
            writes.add(path+"?"+body);
            if (objectId.matches("[0-9]+")) {
                String desired=body.contains("ACTIVE")?"ACTIVE":"PAUSED";
                if(!ignoreStatusUpdate)remoteStatuses.put(objectId,desired);
                boolean uncertain=objectId.equals(failStatusTarget) && (failPause || "ACTIVE".equals(desired));
                byte[] response=(uncertain?"{\"error\":{\"message\":\"fixture lost status response\",\"type\":\"OAuthException\",\"code\":2}}":"{\"success\":true}").getBytes(StandardCharsets.UTF_8);
                exchange.getResponseHeaders().set("Content-Type","application/json");exchange.sendResponseHeaders(uncertain?500:200,response.length);exchange.getResponseBody().write(response);exchange.close();return;
            }
            if(path.endsWith("/campaigns")&&entered!=null){entered.countDown();try{if(!release.await(10,TimeUnit.SECONDS))throw new IllegalStateException("Fixture gate expired");}catch(InterruptedException e){Thread.currentThread().interrupt();}}
            if (path.endsWith("/ads") && rejectAdPagePermission) {
                byte[] response="""
                        {"error":{"message":"Invalid parameter","type":"OAuthException","code":100,"error_subcode":1885499,"is_transient":false,"error_user_title":"Brak uprawnienia reklamodawcy do strony","error_user_msg":"Aby utworzyć reklamę, użytkownik musi mieć uprawnienie reklamodawcy do strony.","fbtrace_id":"fixture-page-permission"}}
                        """.getBytes(StandardCharsets.UTF_8);
                exchange.getResponseHeaders().set("Content-Type","application/json");exchange.sendResponseHeaders(400,response.length);exchange.getResponseBody().write(response);exchange.close();return;
            }
            int setNumber=path.endsWith("/adsets")?setCalls.incrementAndGet():0;
            boolean failed=failSecondSet&&setNumber==2;
            String id=path.endsWith("/campaigns")?"1001":path.endsWith("/adsets")?Integer.toString(2000+setNumber):"4001";
            byte[] response=(failed?"{\"error\":{\"message\":\"fixture uncertain failure\",\"type\":\"OAuthException\",\"code\":2}}":"{\"id\":\""+id+"\",\"success\":true}").getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().set("Content-Type","application/json");exchange.sendResponseHeaders(failed?500:200,response.length);exchange.getResponseBody().write(response);exchange.close();
        });server.start();String endpoint="https://127.0.0.1:"+server.getAddress().getPort();
        APIContext context=new APIContext(endpoint,endpoint,"v25.0","fixture",null,null,false);
        when(accountService.getForRemoteCall(account.getId(),account.getOwnerUserId())).thenReturn(account);
        when(accountService.getForLaunchExecution(account.getId(),account.getOwnerUserId())).thenReturn(account);
        when(accountService.get(account.getId(),account.getOwnerUserId())).thenReturn(account);
        when(factory.apiContextFor(any())).thenReturn(context);when(factory.adAccountFor(any())).thenAnswer(c->new AdAccount(c.<MetaAccountEntity>getArgument(0).getMetaAccountId(),context));
        when(creativeService.createMetaCreative(any(),anyList(),any())).thenReturn(new AdCreative("3001",context));
        doNothing().when(service).readBackCreatedObjects(any(),any(),any());
    }
    @AfterEach void cleanup(){if(release!=null)release.countDown();if(server!=null)server.stop(0);}
    MetaFullLaunchRequest input() {
        return new MetaFullLaunchRequest("Fixture campaign",null,"product",MetaCampaignType.TEST,CampaignPreset.TRAFFIC,
                List.of(new MetaFullLaunchAdSetRequest("PL",5000L,"IMPRESSIONS","LINK_CLICKS","{\"geo_locations\":{\"countries\":[\"PL\"]}}",null),new MetaFullLaunchAdSetRequest("DE",5000L,"IMPRESSIONS","LINK_CLICKS","{\"geo_locations\":{\"countries\":[\"DE\"]}}",null)),
                List.of(new MetaFullLaunchCreativeRequest("Creative",asset.getId(),"Title","Text",null,"SHOP_NOW","https://fixture.example/")),
                List.of(new MetaFullLaunchAdRequest("Ad","PL","Creative")),false,null,null,UUID.randomUUID().toString());
    }
    long creations(String suffix){return writes.stream().filter(s->s.substring(0,s.indexOf('?')).endsWith(suffix)).count();}

    MetaFullLaunchRequest libraryInput() throws Exception {
        var tree=mapper.valueToTree(input());
        ((com.fasterxml.jackson.databind.node.ObjectNode)tree).put("productId",UUID.randomUUID().toString());
        var result=mapper.treeToValue(tree,MetaFullLaunchRequest.class);
        when(librarySource.describe(any())).thenAnswer(call->new CreativeLibrarySourceClient.Descriptor(
                call.getArgument(0),"a".repeat(64),100,"image/jpeg",MetaAssetType.IMAGE,asset.getId()+".jpg"));
        return result.withLibraryAssets(Map.of(asset.getId(),new MetaLibraryAssetRequest("https://fixture.example/render.jpg",null)));
    }
    MetaFullLaunchRequest changed(MetaFullLaunchRequest input,String field,Object value) throws Exception {
        com.fasterxml.jackson.databind.node.ObjectNode tree=mapper.valueToTree(input);tree.set(field,mapper.valueToTree(value));
        return mapper.treeToValue(tree,MetaFullLaunchRequest.class);
    }
    long outbox(UUID id) { return jdbc.queryForObject("select count(*) from outbox_events where aggregate_id=?",Long.class,id.toString()); }

    @org.junit.jupiter.params.ParameterizedTest
    @org.junit.jupiter.params.provider.ValueSource(strings={"{\"data\":[]}","{\"error\":{\"code\":100}}"})
    void pageAvailabilityIsRecheckedAfterAcceptanceBeforeAnyEffect(String providerResponse) throws Exception {
        var row=service.requestAsync(account.getId(),account.getOwnerUserId(),libraryInput());
        assertThat(row.getExecutionConfigurationJson()).contains("654321");
        clearInvocations(librarySource);
        doReturn(providerResponse).when(graph).get(eq("/act_123456/promote_pages"),eq("fixture-token"),anyMap(),any(java.time.Duration.class));
        doReturn("{\"data\":[]}").when(graph).get(eq("/me/accounts"),eq("fixture-token"),anyMap(),any(java.time.Duration.class));
        var failed=service.executeAccepted(row.getId());
        assertThat(failed.getStatus()).isEqualTo(MetaRequestStatus.FAILED);
        assertThat(failed.getCurrentStep()).isEqualTo(MetaLaunchStep.ACCEPTED);
        assertThat(failed.getErrorMessage()).contains(providerResponse.contains("error") ? "PAGE_PROMOTION_UNVERIFIED" : "PAGE_NOT_PROMOTABLE");
        assertThat(failed.getNextRetryAt()).isNull();
        assertThat(writes).isEmpty();
        verifyNoInteractions(creativeService);
        verify(librarySource,never()).download(any());
        assertThat(outbox(row.getId())).isEqualTo(1);
    }

    @org.junit.jupiter.params.ParameterizedTest
    @org.junit.jupiter.params.provider.ValueSource(strings={"pageId","pixelId","businessId","currency","timezone","encryptedAccessToken"})
    void changedAcceptedAccountConfigurationCannotReachMetaOrEnqueueRetry(String field) throws Exception {
        var row=service.requestAsync(account.getId(),account.getOwnerUserId(),input());
        assertThat(row.getExecutionConfigurationJson()).contains("654321").doesNotContain("fixture");
        assertThat(mapper.writeValueAsString(row)).doesNotContain("executionCredentialFingerprint",row.getExecutionCredentialFingerprint());
        org.springframework.test.util.ReflectionTestUtils.setField(account,field,"changed-value");
        accounts.save(account);
        var failed=service.executeAccepted(row.getId());
        assertThat(failed.getStatus()).isEqualTo(MetaRequestStatus.FAILED);
        assertThat(failed.getErrorMessage()).contains("Konfiguracja");
        assertThat(writes).isEmpty();verifyNoInteractions(creativeService);
        assertThat(recovery.inspect(account.getId(),account.getOwnerUserId(),row.getId()).retryAllowed()).isFalse();
        assertThatThrownBy(()->service.retryAsync(account.getId(),row.getId(),account.getOwnerUserId())).hasMessageContaining("Nieznany wynik");
        assertThat(outbox(row.getId())).isEqualTo(1);
    }

    @Test void healthCheckAndDisplayNameDoNotChangeAcceptedExecutionIdentity() {
        var row=service.requestAsync(account.getId(),account.getOwnerUserId(),input());
        account.markHealthValid("New provider name","PLN",null);
        org.springframework.test.util.ReflectionTestUtils.setField(account,"name","New panel name");
        assertThat(MetaLaunchConfiguration.matches(row,account)).isTrue();
        assertThat(service.executeAccepted(row.getId()).getStatus()).isEqualTo(MetaRequestStatus.COMPLETED);
    }

    @Test void legacyConfigurationIsNotInventedFromCurrentAccount() {
        var row=service.requestAsync(account.getId(),account.getOwnerUserId(),input());
        jdbc.update("update meta_full_launch_requests set execution_configuration_json=null,execution_credential_fingerprint=null where id=?",row.getId());
        var failed=service.executeAccepted(row.getId());
        assertThat(failed.getStatus()).isEqualTo(MetaRequestStatus.FAILED);
        assertThat(failed.getErrorMessage()).contains("Starsza próba");
        assertThat(recovery.inspect(account.getId(),account.getOwnerUserId(),row.getId()).requiresReview()).isTrue();
        assertThat(writes).isEmpty();
    }

    @Test void pagePermissionRejectionSurvivesTheWorkerAndJournalWithoutPermittingABlindRetry() {
        rejectAdPagePermission=true;
        var accepted=service.requestAsync(account.getId(),account.getOwnerUserId(),input());
        service.executeAccepted(accepted.getId());
        var saved=requests.findById(accepted.getId()).orElseThrow();
        assertThat(saved.getStatus()).isEqualTo(MetaRequestStatus.FAILED);
        assertThat(saved.getCurrentStep()).isEqualTo(MetaLaunchStep.CREATE_ADS);
        assertThat(saved.getErrorMessage()).contains("Brak uprawnienia reklamodawcy do strony", "100/1885499");
        assertThat(saved.getNextRetryAt()).isNull();
        assertThat(saved.getCompensationStatus()).isEqualTo(MetaLaunchCompensationStatus.COMPLETED);
        var failedStep=journal.steps(saved).stream().filter(s->s.stepKey().equals("ad:0")).findFirst().orElseThrow();
        assertThat(failedStep.status()).isEqualTo("UNCERTAIN");
        assertThat(failedStep.lastError()).isEqualTo(saved.getErrorMessage());
        assertThat(creations("/ads")).isEqualTo(1);
        int writeCount=writes.size();
        assertThatThrownBy(()->service.retryAsync(account.getId(),saved.getId(),account.getOwnerUserId()))
                .hasMessageContaining("Nieznany wynik");
        assertThat(writes).hasSize(writeCount);
    }

    @Test void libraryReplayUsesAcceptedIntentAfterSourceDisappearsAndRemoteCredentialsBecomeUnusable() throws Exception {
        var input=libraryInput();var accepted=service.requestAsync(account.getId(),account.getOwnerUserId(),input);
        var saved=requests.findById(accepted.getId()).orElseThrow();
        assertThat(mapper.readTree(saved.getAcceptedInputJson())).isEqualTo(mapper.readTree(mapper.writeValueAsString(input)));
        assertThat(saved.getPayloadJson()).contains("a".repeat(64));
        clearInvocations(librarySource,accountService);
        when(librarySource.describe(any())).thenThrow(new IllegalStateException("Source deleted"));
        when(accountService.getForRemoteCall(account.getId(),account.getOwnerUserId())).thenThrow(new IllegalStateException("Token expired"));
        when(accountService.getForLaunchExecution(account.getId(),account.getOwnerUserId())).thenThrow(new IllegalStateException("Token expired"));
        assertThat(service.requestAsync(account.getId(),account.getOwnerUserId(),input).getId()).isEqualTo(saved.getId());
        assertThat(service.launch(account.getId(),account.getOwnerUserId(),input).getId()).isEqualTo(saved.getId());
        var after=requests.findById(saved.getId()).orElseThrow();
        assertThat(after.getPayloadJson()).isEqualTo(saved.getPayloadJson());assertThat(after.getUpdatedAt()).isEqualTo(saved.getUpdatedAt());
        assertThat(outbox(saved.getId())).isEqualTo(1);assertThat(writes).isEmpty();
        verifyNoInteractions(librarySource);verify(accountService,never()).getForRemoteCall(any(),any());
    }
    @Test void libraryReplayDoesNotRefreshTheSameUrlToNewContent() throws Exception {
        var input=libraryInput();var row=service.requestAsync(account.getId(),account.getOwnerUserId(),input);
        when(librarySource.describe(any())).thenAnswer(call->new CreativeLibrarySourceClient.Descriptor(call.getArgument(0),"b".repeat(64),100,"image/jpeg",MetaAssetType.IMAGE,asset.getId()+".jpg"));
        clearInvocations(librarySource);
        assertThat(service.requestAsync(account.getId(),account.getOwnerUserId(),input).getPayloadJson()).contains("a".repeat(64)).doesNotContain("b".repeat(64));
        var newInput=changed(input,"idempotencyKey",UUID.randomUUID().toString());
        var next=service.requestAsync(account.getId(),account.getOwnerUserId(),newInput);
        assertThat(next.getId()).isNotEqualTo(row.getId());assertThat(next.getPayloadJson()).contains("b".repeat(64));
        verify(librarySource,times(2)).describe(any());assertThat(writes).isEmpty();
    }
    @Test void changedClientFieldsAndExplicitChecksumConflictWithoutReadingSource() throws Exception {
        var input=libraryInput();var row=service.requestAsync(account.getId(),account.getOwnerUserId(),input);clearInvocations(librarySource);
        for(var change:List.of(changed(input,"name","Another name"),changed(input,"publish",true),
                input.withLibraryAssets(Map.of(asset.getId(),new MetaLibraryAssetRequest("https://fixture.example/new.jpg",null))),
                input.withLibraryAssets(Map.of(asset.getId(),new MetaLibraryAssetRequest("https://fixture.example/render.jpg","a".repeat(64)))),
                input.withLibraryAssets(Map.of(asset.getId(),new MetaLibraryAssetRequest("https://fixture.example/render.jpg","b".repeat(64)))))) {
            assertThatThrownBy(()->service.requestAsync(account.getId(),account.getOwnerUserId(),change)).isInstanceOf(IllegalArgumentException.class).hasMessageContaining("idempotencyKey");
            assertThatThrownBy(()->service.launch(account.getId(),account.getOwnerUserId(),change)).isInstanceOf(IllegalArgumentException.class).hasMessageContaining("idempotencyKey");
        }
        verifyNoInteractions(librarySource);assertThat(outbox(row.getId())).isEqualTo(1);assertThat(writes).isEmpty();
    }
    @Test void concurrentLibrarySubmissionsReadSourceOnlyForTheWinningIdentity() throws Exception {
        var input=libraryInput();var gate=new CountDownLatch(1);
        try(var pool=Executors.newFixedThreadPool(2)) {
            var a=pool.submit(()->{gate.await();return service.requestAsync(account.getId(),account.getOwnerUserId(),input);});
            var b=pool.submit(()->{gate.await();return service.requestAsync(account.getId(),account.getOwnerUserId(),input);});
            gate.countDown();var one=a.get(15,TimeUnit.SECONDS);var two=b.get(15,TimeUnit.SECONDS);
            assertThat(one.getId()).isEqualTo(two.getId());assertThat(outbox(one.getId())).isEqualTo(1);
        }
        verify(librarySource,times(2)).describe(any());assertThat(writes).isEmpty();
    }
    @Test void concurrentDifferentLibraryIntentsCannotShareAnIdentity() throws Exception {
        var input=libraryInput();var another=changed(input,"name","Conflicting name");var gate=new CountDownLatch(1);
        try(var pool=Executors.newFixedThreadPool(2)) {
            var futures=new ArrayList<Future<Boolean>>();
            for(var candidate:List.of(input,another))futures.add(pool.submit(()->{gate.await();try{service.requestAsync(account.getId(),account.getOwnerUserId(),candidate);return true;}catch(IllegalArgumentException conflict){return false;}}));
            gate.countDown();assertThat(futures.get(0).get(15,TimeUnit.SECONDS)^futures.get(1).get(15,TimeUnit.SECONDS)).isTrue();
        }
        var row=requests.findByOwnerUserIdAndMetaAccountIdAndIdempotencyKey(account.getOwnerUserId(),account.getId(),input.idempotencyKey()).orElseThrow();
        assertThat(outbox(row.getId())).isEqualTo(1);verify(librarySource,times(2)).describe(any());assertThat(writes).isEmpty();
    }
    @Test void disabledWritesStillAllowRecoveringAnAcceptedIdentityButBlockNewAcceptance() throws Exception {
        var input=libraryInput();var row=service.requestAsync(account.getId(),account.getOwnerUserId(),input);clearInvocations(librarySource);
        doReturn(false).when(sdkProperties).writeEnabled();
        assertThat(service.requestAsync(account.getId(),account.getOwnerUserId(),input).getId()).isEqualTo(row.getId());
        assertThat(service.launch(account.getId(),account.getOwnerUserId(),input).getId()).isEqualTo(row.getId());
        var next=changed(input,"idempotencyKey",UUID.randomUUID().toString());
        assertThatThrownBy(()->service.requestAsync(account.getId(),account.getOwnerUserId(),next)).hasMessageContaining("disabled");
        assertThatThrownBy(()->service.launch(account.getId(),account.getOwnerUserId(),next)).hasMessageContaining("disabled");
        verifyNoInteractions(librarySource);assertThat(outbox(row.getId())).isEqualTo(1);assertThat(writes).isEmpty();
    }
    @Test void legacyLibraryReplayReusesPinnedVersionWithoutBackfillingOriginalInput() throws Exception {
        var input=libraryInput();var row=service.requestAsync(account.getId(),account.getOwnerUserId(),input);
        jdbc.update("update meta_full_launch_requests set accepted_input_json=null where id=?",row.getId());
        when(librarySource.describe(any())).thenThrow(new IllegalStateException("Source deleted"));clearInvocations(librarySource);
        assertThat(service.requestAsync(account.getId(),account.getOwnerUserId(),input).getId()).isEqualTo(row.getId());
        var pinned=mapper.readValue(row.getPayloadJson(),MetaFullLaunchRequest.class);
        assertThat(service.launch(account.getId(),account.getOwnerUserId(),pinned).getId()).isEqualTo(row.getId());
        var wrong=input.withLibraryAssets(Map.of(asset.getId(),new MetaLibraryAssetRequest("https://fixture.example/render.jpg","b".repeat(64))));
        assertThatThrownBy(()->service.launch(account.getId(),account.getOwnerUserId(),wrong)).hasMessageContaining("idempotencyKey");
        assertThat(requests.findById(row.getId()).orElseThrow().getAcceptedInputJson()).isNull();
        verifyNoInteractions(librarySource);assertThat(outbox(row.getId())).isEqualTo(1);assertThat(writes).isEmpty();
    }
    @Test void cancelledLibraryAttemptCannotBeRevivedAfterSourceDisappears() throws Exception {
        var input=libraryInput();var row=service.cancelUnaccepted(account.getId(),account.getOwnerUserId(),input);
        assertThatThrownBy(()->service.requestAsync(account.getId(),account.getOwnerUserId(),input)).hasMessageContaining("anulowana");
        assertThatThrownBy(()->service.launch(account.getId(),account.getOwnerUserId(),input)).hasMessageContaining("anulowana");
        verifyNoInteractions(librarySource);assertThat(outbox(row.getId())).isZero();assertThat(writes).isEmpty();
    }
    @Test void completedLibraryReplayAndDelayedWorkerDoNotRequireTheSource() throws Exception {
        var input=libraryInput();var row=service.requestAsync(account.getId(),account.getOwnerUserId(),input);
        jdbc.update("update meta_full_launch_requests set status='COMPLETED',current_step='COMPLETED',meta_campaign_id='1001' where id=?",row.getId());
        when(librarySource.describe(any())).thenThrow(new IllegalStateException("Source deleted"));clearInvocations(librarySource);
        assertThat(service.launch(account.getId(),account.getOwnerUserId(),input).getStatus()).isEqualTo(MetaRequestStatus.COMPLETED);
        assertThat(service.executeAccepted(row.getId()).getStatus()).isEqualTo(MetaRequestStatus.COMPLETED);
        assertThatThrownBy(()->service.retryAsync(account.getId(),row.getId(),account.getOwnerUserId())).hasMessageContaining("retried");
        verifyNoInteractions(librarySource);assertThat(outbox(row.getId())).isEqualTo(1);assertThat(writes).isEmpty();
    }
    @Test void synchronousAcceptedFailureCanBeReplayedWithoutRetryingItsLibraryImport() throws Exception {
        var input=libraryInput();when(librarySource.download(any())).thenThrow(new IllegalStateException("Fixture import unavailable"));
        var row=service.launch(account.getId(),account.getOwnerUserId(),input);
        assertThat(row.getStatus()).isEqualTo(MetaRequestStatus.FAILED);assertThat(row.getMetaCampaignId()).isNull();
        assertThat(row.getAcceptedInputJson()).isNotNull();assertThat(outbox(row.getId())).isEqualTo(1);
        when(librarySource.describe(any())).thenThrow(new IllegalStateException("Source deleted"));clearInvocations(librarySource);
        assertThat(service.launch(account.getId(),account.getOwnerUserId(),input).getId()).isEqualTo(row.getId());
        assertThat(service.requestAsync(account.getId(),account.getOwnerUserId(),input).getId()).isEqualTo(row.getId());
        verifyNoInteractions(librarySource);assertThat(writes).isEmpty();
    }
    @Test void identicalKeysRemainScopedToOwnedAccounts() throws Exception {
        var input=libraryInput();var first=service.requestAsync(account.getId(),account.getOwnerUserId(),input);
        var secondAccount=accounts.save(MetaAccountEntity.create(MetaAccountEntity.MetaAccountCreation.builder().ownerUserId(account.getOwnerUserId()).name("Other account").metaAccountId("789012").pageId("654321").currency("PLN").encryptedAccessToken("fixture").build()));
        when(accountService.get(secondAccount.getId(),account.getOwnerUserId())).thenReturn(secondAccount);
        when(accountService.getForRemoteCall(secondAccount.getId(),account.getOwnerUserId())).thenReturn(secondAccount);
        when(accountService.getForLaunchExecution(secondAccount.getId(),account.getOwnerUserId())).thenReturn(secondAccount);
        doReturn("{\"data\":[{\"id\":\"654321\"}]}").when(graph).get(eq("/act_789012/promote_pages"),eq("fixture-token"),anyMap(),any(java.time.Duration.class));
        var second=service.requestAsync(secondAccount.getId(),account.getOwnerUserId(),input);
        assertThat(second.getId()).isNotEqualTo(first.getId());assertThat(second.getMetaAccountId()).isEqualTo(secondAccount.getId());
        when(accountService.get(account.getId(),"other-owner")).thenThrow(new MetaResourceNotFoundException("Meta account not found"));
        clearInvocations(librarySource);
        assertThatThrownBy(()->service.requestAsync(account.getId(),"other-owner",input)).isInstanceOf(MetaResourceNotFoundException.class);
        assertThatThrownBy(()->service.launch(account.getId(),"other-owner",input)).isInstanceOf(MetaResourceNotFoundException.class);
        verifyNoInteractions(librarySource);assertThat(writes).isEmpty();
    }
    @Test void legacyMissingChecksumCannotBeSilentlyReplacedByCurrentSource() throws Exception {
        var input=libraryInput();var row=service.requestAsync(account.getId(),account.getOwnerUserId(),input);
        jdbc.update("update meta_full_launch_requests set accepted_input_json=null,payload_json=? where id=?",mapper.writeValueAsString(input),row.getId());clearInvocations(librarySource);
        assertThatThrownBy(()->service.requestAsync(account.getId(),account.getOwnerUserId(),input)).hasMessageContaining("idempotencyKey");
        verifyNoInteractions(librarySource);assertThat(outbox(row.getId())).isEqualTo(1);assertThat(writes).isEmpty();
    }

    @Test void sourceFailureBeforeAcceptanceLeavesNoRequestOrOutbox() throws Exception {
        var input=libraryInput();when(librarySource.describe(any())).thenThrow(new IllegalStateException("Source unavailable"));
        assertThatThrownBy(()->service.requestAsync(account.getId(),account.getOwnerUserId(),input)).hasMessageContaining("Source unavailable");
        assertThatThrownBy(()->service.launch(account.getId(),account.getOwnerUserId(),input)).hasMessageContaining("Source unavailable");
        assertThat(requests.findByOwnerUserIdAndMetaAccountIdAndIdempotencyKey(account.getOwnerUserId(),account.getId(),input.idempotencyKey())).isEmpty();
        assertThat(writes).isEmpty();
    }

    record ImportedFixture(MetaAssetEntity asset, CreativeLibrarySourceClient.Descriptor descriptor, String key) {}
    ImportedFixture seedImportedVersion(MetaFullLaunchRequest input) {
        var selected=new CreativeLibrarySourceClient.Selection(UUID.fromString(input.productId()),asset.getId(),input.libraryAssets().get(asset.getId()).renderUrl());
        var d=new CreativeLibrarySourceClient.Descriptor(selected,"a".repeat(64),100,"image/jpeg",MetaAssetType.IMAGE,asset.getId()+".jpg");
        String path=MetaLibraryAssetImportService.storagePath(account.getOwnerUserId(),d);
        var uploaded=MetaAssetEntity.create(MetaAssetEntity.MetaAssetCreation.builder().ownerUserId(account.getOwnerUserId()).metaAccountId(account.getId())
                .type(d.type()).storagePath(path).originalFilename(d.originalFilename()).mimeType(d.mimeType()).sizeBytes(d.sizeBytes()).checksum(d.checksum()).build());
        uploaded.markUploaded("confirmed-image-hash",null,account.getMetaAccountId());uploaded=assets.save(uploaded);
        String key=MetaLibraryAssetImportService.receiptKey(account,d),target=uploaded.getId().toString();
        operations.performLibraryAssetImport(account.getOwnerUserId(),account.getId(),key,Map.of(
                "productId",input.productId(),"creativeId",asset.getId().toString(),"checksum",d.checksum(),"sizeBytes",d.sizeBytes(),
                "mimeType",d.mimeType(),"type",d.type().name(),"storagePath",path,"metaAccountId",account.getMetaAccountId()),()->target);
        return new ImportedFixture(uploaded,d,key);
    }
    @Test void partialLibraryLaunchResumesFromReceiptsAfterSourceDeletionWithoutDuplicatingCreatedObjects() throws Exception {
        var input=libraryInput();var row=service.requestAsync(account.getId(),account.getOwnerUserId(),input);seedImportedVersion(input);
        var failOnce=new java.util.concurrent.atomic.AtomicBoolean(true);
        doAnswer(call->{if("adset:1".equals(call.getArgument(2))&&failOnce.compareAndSet(true,false))throw new IllegalStateException("Fixture interrupted before second set write");return call.callRealMethod();})
                .when(journal).create(any(),any(),any(),any(),any(),any());
        var failed=service.executeAccepted(row.getId());
        assertThat(failed.getStatus()).isEqualTo(MetaRequestStatus.FAILED);assertThat(failed.getCompensationStatus()).isEqualTo(MetaLaunchCompensationStatus.COMPLETED);
        assertThat(creations("/campaigns")).isEqualTo(1);assertThat(creations("/adsets")).isEqualTo(1);assertThat(creations("/ads")).isZero();
        when(librarySource.describe(any())).thenThrow(new IllegalStateException("source deleted"));clearInvocations(librarySource);
        service.retryAsync(account.getId(),row.getId(),account.getOwnerUserId());var completed=service.executeAccepted(row.getId());
        assertThat(completed.getStatus()).isEqualTo(MetaRequestStatus.COMPLETED);
        assertThat(creations("/campaigns")).isEqualTo(1);assertThat(creations("/adsets")).isEqualTo(2);assertThat(creations("/ads")).isEqualTo(1);
        verify(creativeService,times(1)).createMetaCreative(any(),anyList(),any());verifyNoInteractions(librarySource);
        assertThat(completed.getPayloadJson()).isEqualTo(row.getPayloadJson());
        assertThat(completed.getAcceptedInputJson()).isEqualTo(row.getAcceptedInputJson());
    }
    @Test void uncertainLibraryProofBlocksManualRetryAndProviderOrSourceReads() throws Exception {
        var input=libraryInput();var row=service.requestAsync(account.getId(),account.getOwnerUserId(),input);var imported=seedImportedVersion(input);
        jdbc.update("update meta_operation_steps set status='UNCERTAIN' where meta_account_id=? and idempotency_key=?",account.getId(),imported.key());clearInvocations(librarySource);
        var failed=service.executeAccepted(row.getId());assertThat(failed.getStatus()).isEqualTo(MetaRequestStatus.FAILED);
        assertThatThrownBy(()->service.retryAsync(account.getId(),row.getId(),account.getOwnerUserId())).hasMessageContaining("Nieznany wynik");
        var inspection=recovery.inspect(account.getId(),account.getOwnerUserId(),row.getId());assertThat(inspection.requiresReview()).isTrue();assertThat(inspection.retryAllowed()).isFalse();assertThat(inspection.canStartNew()).isFalse();
        jdbc.update("update meta_full_launch_requests set next_retry_at=CURRENT_TIMESTAMP - INTERVAL '1 minute' where id=?",row.getId());
        service.enqueueDueRetries(3,100);
        assertThat(requests.findById(row.getId()).orElseThrow().getStatus()).isEqualTo(MetaRequestStatus.FAILED);
        assertThat(outbox(row.getId())).isEqualTo(1);
        verifyNoInteractions(librarySource);assertThat(writes).isEmpty();
    }
    // Lokalna odmowa pierwszego wgrania nie zostawia zapisu, więc następny import przechodzi.
    @Test void locallyRefusedLibraryUploadLeavesNoClaimSoTheNextImportProceeds() {
        String key="library:"+UUID.randomUUID()+":"+"b".repeat(64)+":"+account.getMetaAccountId();Map<String,Object> payload=Map.of("checksum","b".repeat(64));
        assertThatThrownBy(()->operations.performLibraryAssetImport(account.getOwnerUserId(),account.getId(),key,payload,
                ()->{throw MetaApiRateLimitException.refusedLocally(account.getId(),"asset.image.upload",java.time.Duration.ofSeconds(1),"Meta API local rate limit reached");}))
                .isInstanceOf(MetaApiRateLimitException.class);
        assertThat(jdbc.queryForObject("select count(*) from meta_operation_steps where meta_account_id=? and idempotency_key=?",Integer.class,account.getId(),key)).isZero();
        assertThat(operations.performLibraryAssetImport(account.getOwnerUserId(),account.getId(),key,payload,()->"asset-after-wait")).isEqualTo("asset-after-wait");
        assertThat(jdbc.queryForObject("select status from meta_operation_steps where meta_account_id=? and idempotency_key=?",String.class,account.getId(),key)).isEqualTo("COMPLETED");
    }
    // Migracja 054 (zwolnienie zapisów sprzed poprawki) uruchamiana na danych: zwalnia tylko zapis lokalnie odrzuconego wgrania
    // dokładnie tej wersji kreacji; inna wersja, ślad odpowiedzi Meta, inny powód porażki i dwuznaczność zostają UNCERTAIN.
    private static final String LOCAL_REFUSAL="Meta API local rate limit reached for account act_123456. Retry after 1 seconds.";
    String uncertainUpload(String productId,UUID creativeId,String checksum) {
        var d=new CreativeLibrarySourceClient.Descriptor(new CreativeLibrarySourceClient.Selection(UUID.fromString(productId),creativeId,"https://fixture.example/render.jpg"),
                checksum,100,"image/jpeg",MetaAssetType.IMAGE,creativeId+".jpg");
        String key=MetaLibraryAssetImportService.receiptKey(account,d);
        assertThatThrownBy(()->operations.performLibraryAssetImport(account.getOwnerUserId(),account.getId(),key,Map.of(
                "productId",productId,"creativeId",creativeId.toString(),"checksum",checksum,"sizeBytes",d.sizeBytes(),"mimeType",d.mimeType(),"type",d.type().name(),
                "storagePath",MetaLibraryAssetImportService.storagePath(account.getOwnerUserId(),d),"metaAccountId",account.getMetaAccountId()),
                ()->{throw new IllegalStateException("outcome unknown");})).hasMessage("outcome unknown");
        return key;
    }
    record StoppedLaunch(UUID id,String productId,String key) {}
    /** Start przyjęty 10 s temu, niepotwierdzony zapis wgrania jego wersji kreacji i porażka startu na kroku wgrania w tej samej chwili. */
    StoppedLaunch launchStoppedAtUpload(String error) throws Exception {
        var input=libraryInput();var row=service.requestAsync(account.getId(),account.getOwnerUserId(),input);
        jdbc.update("update meta_full_launch_requests set created_at=(CURRENT_TIMESTAMP AT TIME ZONE 'UTC')-interval '10 seconds' where id=?",row.getId());
        String key=uncertainUpload(input.productId(),asset.getId(),"a".repeat(64));
        jdbc.update("update meta_full_launch_requests set status='FAILED',current_step='UPLOAD_OR_REUSE_ASSETS',error_message=?,updated_at=(CURRENT_TIMESTAMP AT TIME ZONE 'UTC') where id=?",error,row.getId());
        return new StoppedLaunch(row.getId(),input.productId(),key);
    }
    @SuppressWarnings("unchecked") int runMigration054() throws Exception {
        try(var in=getClass().getResourceAsStream("/db/changelog/changes/054-release-unsent-library-uploads.yaml")) {
            Map<String,Object> log=new org.yaml.snakeyaml.Yaml().load(in);
            var set=(Map<String,Object>)((Map<String,Object>)((List<Object>)log.get("databaseChangeLog")).get(0)).get("changeSet");
            var sql=(Map<String,Object>)((Map<String,Object>)((List<Object>)set.get("changes")).get(0)).get("sql");
            return jdbc.update((String)sql.get("sql"));
        }
    }
    String uploadStatus(String key) {
        return jdbc.query("select status from meta_operation_steps where meta_account_id=? and idempotency_key=?",rs->rs.next()?rs.getString(1):null,account.getId(),key);
    }
    @Test void migration054ReleasesTheLocallyRefusedUploadButNotAnotherVersionOfTheSameCreative() throws Exception {
        var stopped=launchStoppedAtUpload(LOCAL_REFUSAL);
        String otherVersion=uncertainUpload(stopped.productId(),asset.getId(),"c".repeat(64));
        assertThat(runMigration054()).isEqualTo(1);
        assertThat(uploadStatus(stopped.key())).isNull();assertThat(uploadStatus(otherVersion)).isEqualTo("UNCERTAIN");
    }
    @Test void migration054KeepsAnUploadThatMetaAnswered() throws Exception {
        var stopped=launchStoppedAtUpload(LOCAL_REFUSAL);
        String path=jdbc.queryForObject("select request_payload::jsonb->>'storagePath' from meta_operation_steps where meta_account_id=? and idempotency_key=?",String.class,account.getId(),stopped.key());
        var answered=MetaAssetEntity.create(MetaAssetEntity.MetaAssetCreation.builder().ownerUserId(account.getOwnerUserId()).metaAccountId(account.getId())
                .type(MetaAssetType.IMAGE).storagePath(path).checksum("a".repeat(64)).build());answered.markFailed("Meta rejected the file");assets.save(answered);
        assertThat(runMigration054()).isZero();assertThat(uploadStatus(stopped.key())).isEqualTo("UNCERTAIN");
    }
    @Test void migration054KeepsAnUploadWhoseLaunchWasStoppedByMetaItself() throws Exception {
        var stopped=launchStoppedAtUpload("Meta API rate limit reached for account act_123456. Retry after 1800 seconds.");
        assertThat(runMigration054()).isZero();assertThat(uploadStatus(stopped.key())).isEqualTo("UNCERTAIN");
    }
    @Test void migration054KeepsBothUploadsWhenTheLaunchCouldHaveMadeEitherOfThem() throws Exception {
        var stopped=launchStoppedAtUpload(LOCAL_REFUSAL);UUID second=UUID.randomUUID();
        jdbc.update("update meta_full_launch_requests set payload_json=jsonb_set(payload_json::jsonb,ARRAY['libraryAssets',?],jsonb_build_object('renderUrl','https://fixture.example/second.jpg','checksum',?))::text where id=?",
                second.toString(),"d".repeat(64),stopped.id());
        String other=uncertainUpload(stopped.productId(),second,"d".repeat(64));
        assertThat(runMigration054()).isZero();
        assertThat(uploadStatus(stopped.key())).isEqualTo("UNCERTAIN");assertThat(uploadStatus(other)).isEqualTo("UNCERTAIN");
    }
    @Test void migration054KeepsAnUploadThatAnotherLaunchOfThisVersionLostForADifferentReason() throws Exception {
        var stopped=launchStoppedAtUpload(LOCAL_REFUSAL);
        jdbc.update("""
                insert into meta_full_launch_requests(id,owner_user_id,meta_account_id,campaign_name,product_id,brand_id,campaign_type,preset,status,current_step,payload_json,error_message,created_at,updated_at,idempotency_key,retry_attempts,execution_meta_account_id,cancelled_before_dispatch,closed_after_review)
                select ?,owner_user_id,meta_account_id,campaign_name,product_id,brand_id,campaign_type,preset,status,current_step,payload_json,'Connection reset while uploading',created_at,updated_at,?,retry_attempts,execution_meta_account_id,cancelled_before_dispatch,closed_after_review
                from meta_full_launch_requests where id=?""",UUID.randomUUID(),"other-"+UUID.randomUUID(),stopped.id());
        assertThat(runMigration054()).isZero();assertThat(uploadStatus(stopped.key())).isEqualTo("UNCERTAIN");
    }
    @Test void startedLibraryProofIsNotAnAbsentImport() throws Exception {
        var input=libraryInput();var imported=seedImportedVersion(input);
        jdbc.update("update meta_operation_steps set status='STARTED' where meta_account_id=? and idempotency_key=?",account.getId(),imported.key());clearInvocations(librarySource);
        assertThatThrownBy(()->libraryImports.recover(account,account.getOwnerUserId(),imported.descriptor().selection(),imported.descriptor().checksum())).hasMessageContaining("potwierdzonego wyniku");
        verifyNoInteractions(librarySource);assertThat(writes).isEmpty();
    }
    @Test void tamperedLibraryPayloadCannotBecomeAReusableReceipt() throws Exception {
        var input=libraryInput();var imported=seedImportedVersion(input);
        jdbc.update("update meta_operation_steps set request_payload=replace(request_payload,'image/jpeg','image/png') where meta_account_id=? and idempotency_key=?",account.getId(),imported.key());clearInvocations(librarySource);
        assertThatThrownBy(()->libraryImports.recover(account,account.getOwnerUserId(),imported.descriptor().selection(),imported.descriptor().checksum())).hasMessageContaining("niespójny");
        verifyNoInteractions(librarySource);assertThat(writes).isEmpty();
    }
    @Test void importedAssetFromAnotherPhysicalAccountCannotBeReused() throws Exception {
        var input=libraryInput();var row=service.requestAsync(account.getId(),account.getOwnerUserId(),input);var imported=seedImportedVersion(input);
        jdbc.update("update meta_assets set uploaded_meta_account_id='different-account' where id=?",imported.asset().getId());clearInvocations(librarySource);
        var failed=service.executeAccepted(row.getId());assertThat(failed.getStatus()).isEqualTo(MetaRequestStatus.FAILED);
        var inspected=recovery.inspect(account.getId(),account.getOwnerUserId(),row.getId());
        assertThat(inspected.requiresReview()).isTrue();assertThat(inspected.retryAllowed()).isFalse();assertThat(inspected.canStartNew()).isFalse();
        assertThatThrownBy(()->service.retryAsync(account.getId(),row.getId(),account.getOwnerUserId())).hasMessageContaining("Nieznany wynik");
        jdbc.update("update meta_full_launch_requests set next_retry_at=CURRENT_TIMESTAMP - INTERVAL '1 minute' where id=?",row.getId());
        service.enqueueDueRetries(3,100);
        assertThat(outbox(row.getId())).isEqualTo(1);
        assertThat(requests.findById(row.getId()).orElseThrow().getStatus()).isEqualTo(MetaRequestStatus.FAILED);
        verifyNoInteractions(librarySource);assertThat(writes).isEmpty();
    }
    @Test void reboundLaunchCannotUseReceiptOrCreateOnTheNewPhysicalAccount() throws Exception {
        var input=libraryInput();var row=service.requestAsync(account.getId(),account.getOwnerUserId(),input);seedImportedVersion(input);
        org.springframework.test.util.ReflectionTestUtils.setField(account,"metaAccountId","act_999999");clearInvocations(librarySource);
        var failed=service.executeAccepted(row.getId());assertThat(failed.getStatus()).isEqualTo(MetaRequestStatus.FAILED);
        verifyNoInteractions(librarySource);assertThat(writes).isEmpty();
    }

    MetaFullLaunchRequestEntity resolutionRequest(boolean legacy) {
        var accepted=service.requestAsync(account.getId(),account.getOwnerUserId(),input());
        jdbc.update("update meta_full_launch_requests set status='FAILED',current_step='READBACK',compensation_status='FAILED',error_message='Original readback failure',meta_campaign_id='1001',meta_ad_set_ids_json=?,meta_creative_ids_json=?,meta_ad_ids_json=? where id=?", "{\"PL\":\"2001\",\"DE\":\"2002\"}","{\"Creative\":\"3001\"}","[\"4001\"]",accepted.getId());
        if(legacy)jdbc.update("update meta_full_launch_requests set execution_meta_account_id=null where id=?",accepted.getId());
        verificationRead=true;
        return requests.findById(accepted.getId()).orElseThrow();
    }
    MetaLaunchResolutionService.Acceptance acceptance(MetaLaunchResolutionService.PreparedReview review) {
        return new MetaLaunchResolutionService.Acceptance(review.reviewId(),"Sprawdzono bieżące reklamy i zaakceptowano istniejący wynik.",true);
    }
    long decisions(UUID id) { return jdbc.queryForObject("select count(*) from meta_launch_resolutions where request_id=?",Long.class,id); }

    @Test void acceptingExistingLegacyResultPreservesOriginalIdsAndAuditAndPreventsLateExecution() throws Exception {
        var row=resolutionRequest(true);observedCreativeId="3002";
        var review=resolution.prepare(account.getId(),account.getOwnerUserId(),row.getId());
        assertThat(review.report().differences()).extracting(MetaLaunchVerificationService.Difference::code).containsExactlyInAnyOrder("CREATIVE_LINK","LEGACY_ACCOUNT");
        assertThat(decisions(row.getId())).isZero();assertThat(requests.findById(row.getId()).orElseThrow().getStatus()).isEqualTo(MetaRequestStatus.FAILED);
        var result=resolution.accept(account.getId(),account.getOwnerUserId(),row.getId(),acceptance(review));
        assertThat(result.kind()).isEqualTo("ACCEPT_EXISTING_RESULT");assertThat(result.originalFailure().errorMessage()).isEqualTo("Original readback failure");
        assertThat(result.report().objects()).filteredOn(o->"AD".equals(o.type())).extracting(MetaLaunchVerificationService.ObservedObject::creativeId).containsExactly("3002");
        var saved=requests.findById(row.getId()).orElseThrow();assertThat(saved.getStatus()).isEqualTo(MetaRequestStatus.COMPLETED);assertThat(saved.getExecutionMetaAccountId()).isNull();assertThat(saved.getMetaCreativeIdsJson()).isEqualTo(row.getMetaCreativeIdsJson());assertThat(saved.getPayloadJson()).isEqualTo(row.getPayloadJson());
        assertThat(decisions(row.getId())).isEqualTo(1);assertThat(writes).hasSize(10).allMatch(method->method.startsWith("GET "));
        var inspection=recovery.inspect(account.getId(),account.getOwnerUserId(),row.getId());assertThat(inspection.resolution().reviewId()).isEqualTo(review.reviewId());assertThat(inspection.retryAllowed()).isFalse();assertThat(inspection.canStartNew()).isTrue();
        assertThat(mapper.writeValueAsString(inspection.resolution())).doesNotContain("payloadJson","original_state_json","encryptedAccessToken");
        writes.clear();assertThat(service.executeAccepted(row.getId()).getStatus()).isEqualTo(MetaRequestStatus.COMPLETED);
        assertThatThrownBy(()->service.retryAsync(account.getId(),row.getId(),account.getOwnerUserId())).isInstanceOf(IllegalStateException.class);
        var original=mapper.readValue(row.getPayloadJson(),MetaFullLaunchRequest.class);
        assertThat(service.requestAsync(account.getId(),account.getOwnerUserId(),original).getId()).isEqualTo(row.getId());
        assertThat(service.launch(account.getId(),account.getOwnerUserId(),original).getId()).isEqualTo(row.getId());assertThat(writes).isEmpty();
    }
    @Test void replayAfterLostResponseIsDurableEvenAfterExpiryAndDoesNotReadProviderAgain() throws Exception {
        var row=resolutionRequest(false);var review=resolution.prepare(account.getId(),account.getOwnerUserId(),row.getId());var input=acceptance(review);
        var first=resolution.accept(account.getId(),account.getOwnerUserId(),row.getId(),input);
        jdbc.update("update meta_launch_resolution_reviews set expires_at=now()-interval '1 second' where id=?",review.reviewId());
        writes.clear();doThrow(new IllegalStateException("Provider unavailable")).when(verification).verify(any(),any(),any());
        assertThat(resolution.accept(account.getId(),account.getOwnerUserId(),row.getId(),input)).isEqualTo(first);assertThat(writes).isEmpty();assertThat(decisions(row.getId())).isEqualTo(1);
        assertThatThrownBy(()->resolution.accept(account.getId(),account.getOwnerUserId(),row.getId(),new MetaLaunchResolutionService.Acceptance(review.reviewId(),"Inne uzasadnienie tej samej decyzji.",true))).hasMessageContaining("inną decyzją");
    }
    @Test void changedProviderResultRequiresANewReviewWithoutCompletingTheLaunch() throws Exception {
        var row=resolutionRequest(false);var review=resolution.prepare(account.getId(),account.getOwnerUserId(),row.getId());observedCreativeId="changed-after-review";
        assertThatThrownBy(()->resolution.accept(account.getId(),account.getOwnerUserId(),row.getId(),acceptance(review))).hasMessageContaining("Dane w Meta zmieniły");
        assertThat(decisions(row.getId())).isZero();assertThat(requests.findById(row.getId()).orElseThrow().getStatus()).isEqualTo(MetaRequestStatus.FAILED);
    }
    @Test void changedRecordDuringFinalReadCannotBeConfirmedWithAStaleReview() throws Exception {
        var row=resolutionRequest(false);var review=resolution.prepare(account.getId(),account.getOwnerUserId(),row.getId());
        doAnswer(invocation->{Object report=invocation.callRealMethod();jdbc.update("update meta_full_launch_requests set error_message='Changed in another session' where id=?",row.getId());return report;}).when(verification).verify(account.getId(),account.getOwnerUserId(),row.getId());
        assertThatThrownBy(()->resolution.accept(account.getId(),account.getOwnerUserId(),row.getId(),acceptance(review))).hasMessageContaining("zmieniły się");
        assertThat(decisions(row.getId())).isZero();assertThat(requests.findById(row.getId()).orElseThrow().getStatus()).isEqualTo(MetaRequestStatus.FAILED);
    }
    @Test void expiredReviewMissingAcknowledgementAndWrongOwnerDoNotDispatchProviderReads() throws Exception {
        var row=resolutionRequest(false);var review=resolution.prepare(account.getId(),account.getOwnerUserId(),row.getId());writes.clear();
        assertThatThrownBy(()->resolution.accept(account.getId(),account.getOwnerUserId(),row.getId(),new MetaLaunchResolutionService.Acceptance(review.reviewId(),"Reason that is long enough",false))).hasMessageContaining("Potwierdź");
        assertThatThrownBy(()->resolution.accept(account.getId(),"other-owner",row.getId(),acceptance(review))).isInstanceOf(MetaResourceNotFoundException.class);
        jdbc.update("update meta_launch_resolution_reviews set expires_at=now()-interval '1 second' where id=?",review.reviewId());
        assertThatThrownBy(()->resolution.accept(account.getId(),account.getOwnerUserId(),row.getId(),acceptance(review))).hasMessageContaining("wygasł");
        assertThat(writes).isEmpty();assertThat(decisions(row.getId())).isZero();
    }
    @Test void reviewExpiryDuringFinalProviderReadIsCheckedAgainUnderTheLock() throws Exception {
        var row=resolutionRequest(false);var review=resolution.prepare(account.getId(),account.getOwnerUserId(),row.getId());
        doAnswer(invocation->{Object report=invocation.callRealMethod();doReturn(review.expiresAt().plusSeconds(1)).when(resolutionClock).instant();return report;}).when(verification).verify(account.getId(),account.getOwnerUserId(),row.getId());
        assertThatThrownBy(()->resolution.accept(account.getId(),account.getOwnerUserId(),row.getId(),acceptance(review))).hasMessageContaining("wygasł");
        assertThat(decisions(row.getId())).isZero();assertThat(requests.findById(row.getId()).orElseThrow().getStatus()).isEqualTo(MetaRequestStatus.FAILED);
    }
    @Test void uncertainAndIncompleteResultsCannotBeAcceptedAsAnExistingCompleteCampaign() throws Exception {
        var row=resolutionRequest(false);
        jdbc.update("update meta_full_launch_requests set meta_ad_ids_json=null where id=?",row.getId());
        assertThatThrownBy(()->resolution.prepare(account.getId(),account.getOwnerUserId(),row.getId())).hasMessageContaining("niepełnego lub niepewnego");
        jdbc.update("update meta_full_launch_requests set meta_ad_ids_json='[\"4001\"]' where id=?",row.getId());
        assertThatThrownBy(()->operations.performFullLaunch(account.getOwnerUserId(),account.getId(),row.getId(),"ad:1","FULL_LAUNCH_AD_CREATE",Map.of("fixture",true),()->{throw new IllegalStateException("Uncertain fixture");})).isInstanceOf(IllegalStateException.class);
        assertThatThrownBy(()->resolution.prepare(account.getId(),account.getOwnerUserId(),row.getId())).hasMessageContaining("niepełnego lub niepewnego");assertThat(decisions(row.getId())).isZero();
    }
    @Test void twoReviewsCannotCommitDifferentDecisionsForOneLaunch() throws Exception {
        var row=resolutionRequest(false);var a=resolution.prepare(account.getId(),account.getOwnerUserId(),row.getId());var b=resolution.prepare(account.getId(),account.getOwnerUserId(),row.getId());var gate=new CountDownLatch(1);
        try(var pool=Executors.newFixedThreadPool(2)) {
            var first=pool.submit(()->{gate.await();try{return resolution.accept(account.getId(),account.getOwnerUserId(),row.getId(),acceptance(a));}catch(IllegalStateException e){return null;}});
            var second=pool.submit(()->{gate.await();try{return resolution.accept(account.getId(),account.getOwnerUserId(),row.getId(),acceptance(b));}catch(IllegalStateException e){return null;}});
            gate.countDown();assertThat((first.get(15,TimeUnit.SECONDS)==null)^(second.get(15,TimeUnit.SECONDS)==null)).isTrue();
        }
        assertThat(decisions(row.getId())).isEqualTo(1);assertThat(writes).allMatch(method->method.startsWith("GET "));
    }
    @Test void acceptingAndRetryingSerializeToOneDecision() throws Exception {
        var row=resolutionRequest(false);jdbc.update("update meta_full_launch_requests set compensation_status='COMPLETED' where id=?",row.getId());var review=resolution.prepare(account.getId(),account.getOwnerUserId(),row.getId());var gate=new CountDownLatch(1);
        try(var pool=Executors.newFixedThreadPool(2)) {
            var accepted=pool.submit(()->{gate.await();try{resolution.accept(account.getId(),account.getOwnerUserId(),row.getId(),acceptance(review));return true;}catch(IllegalStateException e){return false;}});
            var retry=pool.submit(()->{gate.await();try{service.retryAsync(account.getId(),row.getId(),account.getOwnerUserId());return true;}catch(IllegalStateException e){return false;}});
            gate.countDown();boolean resolved=accepted.get(15,TimeUnit.SECONDS),retried=retry.get(15,TimeUnit.SECONDS);assertThat(resolved^retried).isTrue();
            assertThat(decisions(row.getId())).isEqualTo(resolved?1:0);assertThat(requests.findById(row.getId()).orElseThrow().getStatus()).isEqualTo(resolved?MetaRequestStatus.COMPLETED:MetaRequestStatus.PENDING);
        }
        assertThat(writes).allMatch(method->method.startsWith("GET "));
    }

    @Test void wrongAccountAndRequestCannotReuseAReviewIdentity() throws Exception {
        var row=resolutionRequest(false);var review=resolution.prepare(account.getId(),account.getOwnerUserId(),row.getId());writes.clear();
        var another=accounts.save(MetaAccountEntity.create(MetaAccountEntity.MetaAccountCreation.builder().ownerUserId(account.getOwnerUserId()).name("Other").metaAccountId("777777").encryptedAccessToken("fixture").build()));
        assertThatThrownBy(()->resolution.accept(another.getId(),account.getOwnerUserId(),row.getId(),acceptance(review))).isInstanceOf(MetaResourceNotFoundException.class);
        assertThatThrownBy(()->resolution.accept(account.getId(),account.getOwnerUserId(),UUID.randomUUID(),acceptance(review))).isInstanceOf(MetaResourceNotFoundException.class);
        assertThat(writes).isEmpty();assertThat(decisions(row.getId())).isZero();
    }
    @Test void acceptingObservedActiveObjectsDoesNotPretendTheyWerePaused() throws Exception {
        var row=resolutionRequest(false);observedStatus="ACTIVE";
        var review=resolution.prepare(account.getId(),account.getOwnerUserId(),row.getId());
        assertThat(review.report().requestedPublish()).isFalse();assertThat(review.report().differences()).hasSize(4);
        var result=resolution.accept(account.getId(),account.getOwnerUserId(),row.getId(),acceptance(review));
        assertThat(result.report().objects()).allMatch(object->"ACTIVE".equals(object.status()));
        assertThat(writes).allMatch(method->method.startsWith("GET "));
    }
    @Test void persistenceFailureRollsBackDecisionAndCompletionTogether() throws Exception {
        var row=resolutionRequest(false);var review=resolution.prepare(account.getId(),account.getOwnerUserId(),row.getId());
        doThrow(new IllegalStateException("Fixture persistence failure")).when(requests).save(argThat(value->value!=null&&row.getId().equals(value.getId())&&value.getStatus()==MetaRequestStatus.COMPLETED));
        assertThatThrownBy(()->resolution.accept(account.getId(),account.getOwnerUserId(),row.getId(),acceptance(review))).hasMessageContaining("Fixture persistence failure");
        assertThat(decisions(row.getId())).isZero();assertThat(requests.findById(row.getId()).orElseThrow().getStatus()).isEqualTo(MetaRequestStatus.FAILED);
    }
    @Test void durableConcurrentDecisionWinsOverStaleVerification() throws Exception {
        var row=resolutionRequest(true);var review=resolution.prepare(account.getId(),account.getOwnerUserId(),row.getId());
        var first=new java.util.concurrent.atomic.AtomicBoolean(true);
        doAnswer(call->{
            var report=(MetaLaunchVerificationService.Report)call.callRealMethod();
            if(first.compareAndSet(true,false)) {
                resolution.accept(account.getId(),account.getOwnerUserId(),row.getId(),acceptance(review));
                var differences=new ArrayList<>(report.differences());
                differences.add(new MetaLaunchVerificationService.Difference("LOCAL_STATE_CHANGED",null,null,null,"Stan zmienił się podczas odczytu."));
                return new MetaLaunchVerificationService.Report(report.requestId(),report.startedAt(),report.observedAt(),report.physicalAccountId(),report.requestedPublish(),report.objects(),differences);
            }
            return report;
        }).when(verification).verify(any(),any(),any());
        assertThat(resolution.accept(account.getId(),account.getOwnerUserId(),row.getId(),acceptance(review)).reviewId()).isEqualTo(review.reviewId());
        assertThat(decisions(row.getId())).isEqualTo(1);
    }

    @Test void concurrentReplayOfTheSameDecisionReturnsOneDurableResult() throws Exception {
        var row=resolutionRequest(false);var review=resolution.prepare(account.getId(),account.getOwnerUserId(),row.getId());var input=acceptance(review);var gate=new CountDownLatch(1);
        try(var pool=Executors.newFixedThreadPool(2)) {
            var first=pool.submit(()->{gate.await();return resolution.accept(account.getId(),account.getOwnerUserId(),row.getId(),input);});
            var second=pool.submit(()->{gate.await();return resolution.accept(account.getId(),account.getOwnerUserId(),row.getId(),input);});
            gate.countDown();assertThat(first.get(15,TimeUnit.SECONDS)).isEqualTo(second.get(15,TimeUnit.SECONDS));
        }
        assertThat(decisions(row.getId())).isEqualTo(1);assertThat(writes).allMatch(method->method.startsWith("GET "));
    }

    @Test void acceptanceCanRestoreCampaignPointerFromItsDurableVerifiedReceipt() throws Exception {
        var row=resolutionRequest(false);jdbc.update("update meta_full_launch_requests set meta_campaign_id=null where id=?",row.getId());
        operations.performFullLaunch(account.getOwnerUserId(),account.getId(),row.getId(),"campaign","FULL_LAUNCH_CAMPAIGN_CREATE",Map.of("fixture",true),()->"1001");
        var review=resolution.prepare(account.getId(),account.getOwnerUserId(),row.getId());
        resolution.accept(account.getId(),account.getOwnerUserId(),row.getId(),acceptance(review));
        assertThat(requests.findById(row.getId()).orElseThrow().getMetaCampaignId()).isEqualTo("1001");
        var original=mapper.readTree(jdbc.queryForObject("select original_state_json from meta_launch_resolution_reviews where id=?",String.class,review.reviewId()));
        assertThat(original.path("metaCampaignId").isNull()).isTrue();assertThat(writes).allMatch(method->method.startsWith("GET "));
    }
    @Test void absenceOfObservedCreativeReferenceCannotBeAcceptedAsKnownDrift() {
        var row=resolutionRequest(false);observedCreativeId="";
        assertThatThrownBy(()->resolution.prepare(account.getId(),account.getOwnerUserId(),row.getId())).hasMessageContaining("niepełnego lub niepewnego");assertThat(decisions(row.getId())).isZero();
    }

    @Test void verificationUsesFreshScopedSdkReadsAndLeavesFailedRequestUntouched() throws Exception {
        var accepted=service.requestAsync(account.getId(),account.getOwnerUserId(),input());
        jdbc.update("update meta_full_launch_requests set status='FAILED',current_step='READBACK',meta_campaign_id='1001',meta_ad_set_ids_json=?,meta_creative_ids_json=?,meta_ad_ids_json=? where id=?", "{\"PL\":\"2001\",\"DE\":\"2002\"}","{\"Creative\":\"3001\"}","[\"4001\"]",accepted.getId());
        var before=requests.findById(accepted.getId()).orElseThrow();verificationRead=true;
        var report=verification.verify(account.getId(),account.getOwnerUserId(),accepted.getId());
        assertThat(report.differences()).isEmpty();assertThat(report.objects()).hasSize(4);
        assertThat(writes).hasSize(5).allMatch(method->method.startsWith("GET "));
        var after=requests.findById(accepted.getId()).orElseThrow();assertThat(after.getStatus()).isEqualTo(MetaRequestStatus.FAILED);assertThat(after.getUpdatedAt()).isEqualTo(before.getUpdatedAt());
        assertThat(after.getExecutionMetaAccountId()).isEqualTo(before.getExecutionMetaAccountId());
    }

    @Test void cancellationTombstoneRejectsDelayedSubmissionAndNeverEnqueues() {
        var payload=input();
        var cancelled=service.cancelUnaccepted(account.getId(),account.getOwnerUserId(),payload);
        assertThat(service.cancelUnaccepted(account.getId(),account.getOwnerUserId(),payload).getId()).isEqualTo(cancelled.getId());
        assertThatThrownBy(()->service.requestAsync(account.getId(),account.getOwnerUserId(),payload)).hasMessageContaining("anulowana");
        assertThatThrownBy(()->service.retryAsync(account.getId(),cancelled.getId(),account.getOwnerUserId())).hasMessageContaining("Anulowanej");
        assertThat(service.executeAccepted(cancelled.getId()).isCancelledBeforeDispatch()).isTrue();
        assertThat(jdbc.queryForObject("select count(*) from outbox_events where aggregate_id=?",Long.class,cancelled.getId().toString())).isZero();
        var inspected=recovery.lookup(account.getId(),account.getOwnerUserId(),payload.idempotencyKey()).launch();
        assertThat(inspected.cancelledBeforeDispatch()).isTrue();assertThat(inspected.canStartNew()).isTrue();assertThat(inspected.retryAllowed()).isFalse();
        assertThat(writes).isEmpty();
    }
    @Test void acceptedSubmissionCannotBeCancelledOrImmediatelyReenqueued() {
        var payload=input();var accepted=service.requestAsync(account.getId(),account.getOwnerUserId(),payload);
        assertThatThrownBy(()->service.cancelUnaccepted(account.getId(),account.getOwnerUserId(),payload)).hasMessageContaining("już przyjęte");
        assertThatThrownBy(()->service.retryAsync(account.getId(),accepted.getId(),account.getOwnerUserId())).hasMessageContaining("oczekuje już");
        assertThat(service.requestAsync(account.getId(),account.getOwnerUserId(),payload).getId()).isEqualTo(accepted.getId());
        assertThat(jdbc.queryForObject("select count(*) from outbox_events where aggregate_id=?",Long.class,accepted.getId().toString())).isEqualTo(1);
        assertThat(writes).isEmpty();
    }
    @Test void acceptanceAndCancellationSerializeToOneDurableDecision() throws Exception {
        var payload=input();var gate=new CountDownLatch(1);
        try(var pool=Executors.newFixedThreadPool(2)) {
            var submitted=pool.submit(()->{gate.await();try{return service.requestAsync(account.getId(),account.getOwnerUserId(),payload);}catch(IllegalStateException e){return null;}});
            var cancelled=pool.submit(()->{gate.await();try{return service.cancelUnaccepted(account.getId(),account.getOwnerUserId(),payload);}catch(IllegalStateException e){return null;}});
            gate.countDown();var a=submitted.get(15,TimeUnit.SECONDS);var c=cancelled.get(15,TimeUnit.SECONDS);
            assertThat((a==null)^(c==null)).isTrue();
            var saved=requests.findByOwnerUserIdAndMetaAccountIdAndIdempotencyKey(account.getOwnerUserId(),account.getId(),payload.idempotencyKey()).orElseThrow();
            assertThat(saved.isCancelledBeforeDispatch()).isEqualTo(c!=null);
            assertThat(jdbc.queryForObject("select count(*) from outbox_events where aggregate_id=?",Long.class,saved.getId().toString())).isEqualTo(c!=null?0:1);
        }
        assertThat(writes).isEmpty();
    }
    @Test void recoveryScopesHistoryAndDistinguishesUncertainPartialResults() throws Exception {
        failSecondSet=true;var payload=input();var accepted=service.requestAsync(account.getId(),account.getOwnerUserId(),payload);
        var pending=recovery.inspect(account.getId(),account.getOwnerUserId(),accepted.getId());
        assertThat(pending.retryAllowed()).isFalse();assertThat(pending.canStartNew()).isFalse();
        service.executeAccepted(accepted.getId());
        var inspected=recovery.inspect(account.getId(),account.getOwnerUserId(),accepted.getId());
        assertThat(inspected.requiresReview()).isTrue();assertThat(inspected.retryAllowed()).isFalse();assertThat(inspected.canStartNew()).isFalse();
        assertThat(inspected.request().metaCampaignId()).isEqualTo("1001");
        assertThat(inspected.steps()).extracting(MetaOperationJournal.Step::status).contains("UNCERTAIN");
        assertThat(mapper.writeValueAsString(inspected)).doesNotContain("payloadJson","encryptedAccessToken","fixture-hash");
        assertThat(recovery.history(account.getId(),account.getOwnerUserId(),"product",0,20).total()).isEqualTo(1);
        assertThat(recovery.history(account.getId(),account.getOwnerUserId(),"other",0,20).items()).isEmpty();
        assertThatThrownBy(()->recovery.inspect(account.getId(),"another-owner",accepted.getId())).isInstanceOf(MetaResourceNotFoundException.class);
        assertThatThrownBy(()->recovery.lookup(account.getId(),"another-owner",payload.idempotencyKey())).isInstanceOf(MetaResourceNotFoundException.class);
        assertThat(recovery.lookup(account.getId(),account.getOwnerUserId(),"missing").launch()).isNull();
    }

    @Test void recoveryBlocksNewAttemptWhileAutomaticRetryIsScheduled() {
        var accepted=service.requestAsync(account.getId(),account.getOwnerUserId(),input());
        jdbc.update("update meta_full_launch_requests set status='FAILED',next_retry_at=now()+interval '30 minutes' where id=?",accepted.getId());
        var inspected=recovery.inspect(account.getId(),account.getOwnerUserId(),accepted.getId());
        assertThat(inspected.retryAllowed()).isTrue();assertThat(inspected.canStartNew()).isFalse();
        service.retryAsync(account.getId(),accepted.getId(),account.getOwnerUserId());
        var queued=recovery.inspect(account.getId(),account.getOwnerUserId(),accepted.getId());
        assertThat(queued.request().status()).isEqualTo("PENDING");assertThat(queued.retryAllowed()).isFalse();assertThat(queued.canStartNew()).isFalse();
        assertThat(writes).isEmpty();
    }
    @Test void recoveryDistinguishesStaleLegacyAndReboundRequests() throws Exception {
        var accepted=service.requestAsync(account.getId(),account.getOwnerUserId(),input());
        jdbc.update("update meta_full_launch_requests set updated_at=(now() at time zone 'UTC')-interval '20 minutes' where id=?",accepted.getId());
        mapper.readValue(accepted.getPayloadJson(),MetaFullLaunchRequest.class);
        var stale=recovery.inspect(account.getId(),account.getOwnerUserId(),accepted.getId());
        assertThat(stale.retryAllowed()).as(stale.toString()).isTrue();
        jdbc.update("update meta_full_launch_requests set execution_meta_account_id=null where id=?",accepted.getId());
        var legacy=recovery.inspect(account.getId(),account.getOwnerUserId(),accepted.getId());
        assertThat(legacy.requiresReview()).isTrue();assertThat(legacy.retryAllowed()).isFalse();assertThat(legacy.canStartNew()).isFalse();
        jdbc.update("update meta_full_launch_requests set execution_meta_account_id='different-account' where id=?",accepted.getId());
        var rebound=recovery.inspect(account.getId(),account.getOwnerUserId(),accepted.getId());
        assertThat(rebound.requiresReview()).isTrue();assertThat(rebound.retryAllowed()).isFalse();
        assertThatThrownBy(()->recovery.history(account.getId(),account.getOwnerUserId(),null,-1,20)).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(()->recovery.history(account.getId(),account.getOwnerUserId(),null,0,51)).isInstanceOf(IllegalArgumentException.class);
        assertThat(writes).isEmpty();
    }

    @Test void secondHttpFailurePreservesFirstIdAndNeverRedispatchesUnknown() {
        failSecondSet=true;
        var accepted=service.requestAsync(account.getId(),account.getOwnerUserId(),input());
        var failed=service.executeAccepted(accepted.getId());
        assertThat(failed.getStatus()).isEqualTo(MetaRequestStatus.FAILED);
        assertThat(failed.getMetaCampaignId()).isEqualTo("1001");assertThat(failed.getMetaAdSetIdsJson()).contains("2001").doesNotContain("2002");
        assertThat(failed.getNextRetryAt()).isNull();
        assertThat(journal.steps(failed).stream().filter(s->!s.stepKey().startsWith("status:"))).extracting(MetaOperationJournal.Step::status).containsExactly("COMPLETED","COMPLETED","UNCERTAIN");
        assertThat(journal.steps(failed)).anyMatch(s->s.stepKey().equals("status:0:PAUSED:ADSET:2001") && s.status().equals("COMPLETED"));
        service.executeAccepted(accepted.getId());
        assertThat(creations("/campaigns")).isEqualTo(1);assertThat(creations("/adsets")).isEqualTo(2);
        assertThat(operations.list(account.getId(),"different-owner","full-launch:"+accepted.getId())).isEmpty();
    }

    @Test void publicationReceiptsSurviveRollbackAndRedeliveryDoesNotWriteAgain() throws Exception {
        var accepted=service.requestAsync(account.getId(),account.getOwnerUserId(),changed(input(),"publish",true));
        assertThatThrownBy(()->transactions.commit(()->{
            assertThat(service.executeAccepted(accepted.getId()).getStatus()).isEqualTo(MetaRequestStatus.COMPLETED);
            throw new IllegalStateException("lost launch commit");
        })).hasMessageContaining("lost launch commit");
        int before=writes.size();
        assertThat(service.executeAccepted(accepted.getId()).getStatus()).isEqualTo(MetaRequestStatus.COMPLETED);
        assertThat(writes).hasSize(before);
        assertThat(remoteStatuses).containsEntry("1001","ACTIVE").containsEntry("2001","ACTIVE").containsEntry("2002","ACTIVE").containsEntry("4001","ACTIVE");
        assertThat(journal.steps(accepted).stream().filter(s->s.operation().endsWith("_ACTIVE"))).hasSize(4);
        verificationRead=true;observedStatus="ACTIVE";
        assertThat(verification.verify(account.getId(),account.getOwnerUserId(),accepted.getId()).differences()).isEmpty();
    }

    @Test void completedActivationFollowedByCompensationCanBePublishedInNextRetryRound() throws Exception {
        var accepted=service.requestAsync(account.getId(),account.getOwnerUserId(),changed(input(),"publish",true));
        doThrow(new IllegalStateException("fixture readback failed")).when(service).readBackCreatedObjects(any(),any(),any());
        var failed=service.executeAccepted(accepted.getId());
        assertThat(failed.getCompensationStatus()).isEqualTo(MetaLaunchCompensationStatus.COMPLETED);
        assertThat(remoteStatuses.values()).containsOnly("PAUSED");
        int before=writes.size();service.executeAccepted(accepted.getId());
        assertThat(writes).hasSize(before); // An old delivery cannot reactivate a compensated round.
        doNothing().when(service).readBackCreatedObjects(any(),any(),any());
        service.retryAsync(account.getId(),accepted.getId(),account.getOwnerUserId());
        assertThat(service.executeAccepted(accepted.getId()).getStatus()).isEqualTo(MetaRequestStatus.COMPLETED);
        assertThat(remoteStatuses.values()).containsOnly("ACTIVE");
        assertThat(journal.steps(accepted).stream().filter(s->s.operation().endsWith("_ACTIVE"))).hasSize(8);
        assertThat(creations("/campaigns")).isEqualTo(1);assertThat(creations("/adsets")).isEqualTo(2);
    }

    @Test void compensationSurvivesRollbackAndOldDeliveryCannotCreateMissingObjects() throws Exception {
        var accepted=service.requestAsync(account.getId(),account.getOwnerUserId(),input());
        var failOnce=new java.util.concurrent.atomic.AtomicBoolean(true);
        doAnswer(call->{if("adset:1".equals(call.getArgument(2))&&failOnce.compareAndSet(true,false))throw new IllegalStateException("interrupted before second set");return call.callRealMethod();})
                .when(journal).create(any(),any(),any(),any(),any(),any());
        assertThatThrownBy(()->transactions.commit(()->{
            assertThat(service.executeAccepted(accepted.getId()).getCompensationStatus()).isEqualTo(MetaLaunchCompensationStatus.COMPLETED);
            throw new IllegalStateException("lost compensated launch commit");
        })).hasMessageContaining("lost compensated launch commit");
        assertThat(requests.findById(accepted.getId()).orElseThrow().getStatus()).isEqualTo(MetaRequestStatus.PENDING);
        int before=writes.size();var failed=service.executeAccepted(accepted.getId());
        assertThat(failed.getStatus()).isEqualTo(MetaRequestStatus.FAILED);assertThat(writes).hasSize(before);
        assertThat(creations("/adsets")).isEqualTo(1);
        service.retryAsync(account.getId(),accepted.getId(),account.getOwnerUserId());
        assertThat(service.executeAccepted(accepted.getId()).getStatus()).isEqualTo(MetaRequestStatus.COMPLETED);
        assertThat(creations("/campaigns")).isEqualTo(1);assertThat(creations("/adsets")).isEqualTo(2);
    }

    @Test void lostStatusResponseRemainsUncertainDespiteSuccessfulCompensation() throws Exception {
        failStatusTarget="2001";
        var accepted=service.requestAsync(account.getId(),account.getOwnerUserId(),changed(input(),"publish",true));
        var failed=service.executeAccepted(accepted.getId());
        assertThat(failed.getStatus()).isEqualTo(MetaRequestStatus.FAILED);
        assertThat(failed.getCompensationStatus()).isEqualTo(MetaLaunchCompensationStatus.COMPLETED);
        assertThat(journal.steps(failed)).anyMatch(s->s.operation().equals("FULL_LAUNCH_ADSET_ACTIVE") && s.status().equals("UNCERTAIN"));
        assertThat(failed.getNextRetryAt()).isNull();
        assertThatThrownBy(()->service.retryAsync(account.getId(),failed.getId(),account.getOwnerUserId())).hasMessageContaining("Nieznany wynik");
        assertThat(recovery.inspect(account.getId(),account.getOwnerUserId(),failed.getId()).requiresReview()).isTrue();
        assertThat(remoteStatuses.values()).containsOnly("PAUSED");
    }

    @Test void statusReceiptCommitFailureLeavesStartedAndNeverRepeatsActivation() throws Exception {
        var accepted=service.requestAsync(account.getId(),account.getOwnerUserId(),changed(input(),"publish",true));
        jdbc.execute("CREATE FUNCTION fail_status_receipt() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.idempotency_key='full-launch:"+accepted.getId()+"' AND NEW.operation='FULL_LAUNCH_AD_ACTIVE' AND NEW.status='COMPLETED' THEN RAISE EXCEPTION 'fixture status commit failure'; END IF; RETURN NEW; END $$");
        jdbc.execute("CREATE TRIGGER fail_status_receipt BEFORE UPDATE ON meta_operation_steps FOR EACH ROW EXECUTE FUNCTION fail_status_receipt()");
        try { assertThat(service.executeAccepted(accepted.getId()).getStatus()).isEqualTo(MetaRequestStatus.FAILED); }
        finally { jdbc.execute("DROP TRIGGER fail_status_receipt ON meta_operation_steps");jdbc.execute("DROP FUNCTION fail_status_receipt()"); }
        assertThat(journal.steps(accepted)).anyMatch(s->s.operation().equals("FULL_LAUNCH_AD_ACTIVE") && s.status().equals("STARTED"));
        int before=writes.size();service.executeAccepted(accepted.getId());assertThat(writes).hasSize(before);
        assertThat(remoteStatuses.get("4001")).isEqualTo("PAUSED");
    }

    @Test void changedProviderStateAfterReceiptDoesNotSilentlyReactivate() throws Exception {
        var accepted=service.requestAsync(account.getId(),account.getOwnerUserId(),changed(input(),"publish",true));
        assertThatThrownBy(()->transactions.commit(()->{service.executeAccepted(accepted.getId());throw new IllegalStateException("rollback");})).hasMessageContaining("rollback");
        remoteStatuses.put("4001","PAUSED");int before=writes.size();
        var failed=service.executeAccepted(accepted.getId());assertThat(failed.getStatus()).isEqualTo(MetaRequestStatus.FAILED);
        assertThat(writes.subList(before,writes.size())).noneMatch(s->s.contains("ACTIVE"));
        assertThat(remoteStatuses.values()).containsOnly("PAUSED");
        assertThat(failed.getNextRetryAt()).isNull();
        assertThatThrownBy(()->service.retryAsync(account.getId(),failed.getId(),account.getOwnerUserId())).hasMessageContaining("Nieznany wynik");
        assertThat(journal.steps(failed)).anyMatch(s->s.operation().equals("FULL_LAUNCH_STATUS_CONFLICT") && s.status().equals("UNCERTAIN"));
    }

    @Test void compensationContinuesAfterParentFailureAndNeverClaimsCompletion() throws Exception {
        var accepted=service.requestAsync(account.getId(),account.getOwnerUserId(),changed(input(),"publish",true));
        doAnswer(call->{failStatusTarget="1001";failPause=true;throw new IllegalStateException("readback failed");}).when(service).readBackCreatedObjects(any(),any(),any());
        var failed=service.executeAccepted(accepted.getId());
        assertThat(failed.getCompensationStatus()).isEqualTo(MetaLaunchCompensationStatus.FAILED);
        assertThat(journal.steps(failed)).anyMatch(s->s.operation().equals("FULL_LAUNCH_CAMPAIGN_PAUSED") && s.status().equals("UNCERTAIN"));
        assertThat(remoteStatuses.get("4001")).isEqualTo("PAUSED");assertThat(remoteStatuses.get("2001")).isEqualTo("PAUSED");
        assertThat(failed.getNextRetryAt()).isNull();
    }

    @Test void statusUpdateRequiresMatchingAccountAndActualReadback() throws Exception {
        var accepted=service.requestAsync(account.getId(),account.getOwnerUserId(),input());
        wrongStatusAccount="999999";
        assertThatThrownBy(()->statuses.set(accepted,account,MetaFullLaunchStatusService.Kind.AD,"4001",true)).hasMessageContaining("konto");
        assertThat(writes).isEmpty();
        wrongStatusAccount=null;ignoreStatusUpdate=true;
        assertThatThrownBy(()->statuses.set(accepted,account,MetaFullLaunchStatusService.Kind.AD,"4002",true)).hasMessageContaining("Status Meta");
        assertThat(journal.steps(accepted)).allMatch(s->s.status().equals("UNCERTAIN"));
    }

    @Test void lostLaunchTransactionReusesDurableReceiptsOnRedelivery() throws Exception {
        var accepted=service.requestAsync(account.getId(),account.getOwnerUserId(),input());
        assertThatThrownBy(()->transactions.commit(()->{
            assertThat(service.executeAccepted(accepted.getId()).getStatus()).isEqualTo(MetaRequestStatus.COMPLETED);
            throw new IllegalStateException("worker terminated before launch commit");
        })).hasMessageContaining("worker terminated");
        assertThat(requests.findById(accepted.getId()).orElseThrow().getStatus()).isEqualTo(MetaRequestStatus.PENDING);
        long before=writes.size();
        var recovered=service.executeAccepted(accepted.getId());
        assertThat(recovered.getStatus()).isEqualTo(MetaRequestStatus.COMPLETED);assertThat(recovered.getMetaAdIdsJson()).contains("4001");
        assertThat(writes).hasSize((int)before);assertThat(creations("/adsets")).isEqualTo(2);
        verify(creativeService,times(1)).createMetaCreative(any(),anyList(),any());
    }

    @Test void concurrentWorkersSerializeUntilDurableCompletion() throws Exception {
        var accepted=service.requestAsync(account.getId(),account.getOwnerUserId(),input());entered=new CountDownLatch(1);release=new CountDownLatch(1);
        try(var pool=Executors.newFixedThreadPool(2)) {
            var first=pool.submit(()->service.executeAccepted(accepted.getId()));assertThat(entered.await(5,TimeUnit.SECONDS)).isTrue();
            var second=pool.submit(()->service.executeAccepted(accepted.getId()));
            assertThatThrownBy(()->second.get(250,TimeUnit.MILLISECONDS)).isInstanceOf(TimeoutException.class);
            release.countDown();assertThat(first.get(15,TimeUnit.SECONDS).getStatus()).isEqualTo(MetaRequestStatus.COMPLETED);assertThat(second.get(15,TimeUnit.SECONDS).getStatus()).isEqualTo(MetaRequestStatus.COMPLETED);
        }
        assertThat(creations("/campaigns")).isEqualTo(1);assertThat(creations("/adsets")).isEqualTo(2);
    }

    @Test void concurrentSubmissionsShareTheCommittedIdentityAndOutbox() throws Exception {
        var payload=input();try(var pool=Executors.newFixedThreadPool(2)) {
            var a=pool.submit(()->service.requestAsync(account.getId(),account.getOwnerUserId(),payload));var b=pool.submit(()->service.requestAsync(account.getId(),account.getOwnerUserId(),payload));
            var one=a.get(15,TimeUnit.SECONDS);var two=b.get(15,TimeUnit.SECONDS);assertThat(one.getId()).isEqualTo(two.getId());
            assertThat(jdbc.queryForObject("select count(*) from outbox_events where aggregate_id=?",Long.class,one.getId().toString())).isEqualTo(1);
        }assertThat(writes).isEmpty();
    }

    @Test void synchronousAcceptanceCommitsBeforeAnyProviderWrite() throws Exception {
        doAnswer(call->{
            var launch=call.<MetaFullLaunchRequestEntity>getArgument(1);
            assertThat(requests.findById(launch.getId())).isPresent();
            assertThat(jdbc.queryForObject("select count(*) from outbox_events where aggregate_id=?",Long.class,launch.getId().toString())).isEqualTo(1);
            return call.callRealMethod();
        }).when(service).createCampaign(any(),any());
        assertThat(service.launch(account.getId(),account.getOwnerUserId(),input()).getStatus()).isEqualTo(MetaRequestStatus.COMPLETED);
    }

    @Test void receiptCommitFailureDoesNotRepeatSuccessfulProviderCreation() {
        var accepted=service.requestAsync(account.getId(),account.getOwnerUserId(),input());
        jdbc.execute("CREATE FUNCTION fail_full_launch_receipt() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.idempotency_key='full-launch:"+accepted.getId()+"' AND NEW.status='COMPLETED' THEN RAISE EXCEPTION 'fixture receipt commit failure'; END IF; RETURN NEW; END $$");
        jdbc.execute("CREATE TRIGGER fail_full_launch_receipt BEFORE UPDATE ON meta_operation_steps FOR EACH ROW EXECUTE FUNCTION fail_full_launch_receipt()");
        try {
            assertThat(service.executeAccepted(accepted.getId()).getStatus()).isEqualTo(MetaRequestStatus.FAILED);
        } finally {
            jdbc.execute("DROP TRIGGER fail_full_launch_receipt ON meta_operation_steps");jdbc.execute("DROP FUNCTION fail_full_launch_receipt()");
        }
        assertThat(journal.steps(accepted)).extracting(MetaOperationJournal.Step::status).containsExactly("STARTED");
        service.executeAccepted(accepted.getId());assertThat(creations("/campaigns")).isEqualTo(1);
        assertThat(creations("/adsets")).isZero();
    }

    @Test void physicalAccountRebindingAndLegacyRequestsCannotWrite() {
        var accepted=service.requestAsync(account.getId(),account.getOwnerUserId(),input());
        org.springframework.test.util.ReflectionTestUtils.setField(account,"metaAccountId","999999");
        var failed=service.executeAccepted(accepted.getId());assertThat(failed.getErrorMessage()).contains("Konto Meta zmieniło");assertThat(writes).isEmpty();
        jdbc.update("update meta_full_launch_requests set execution_meta_account_id=null,status='PENDING' where id=?",accepted.getId());
        var legacy=service.executeAccepted(accepted.getId());assertThat(legacy.getErrorMessage()).contains("przed trwałym");assertThat(writes).isEmpty();
    }
}
