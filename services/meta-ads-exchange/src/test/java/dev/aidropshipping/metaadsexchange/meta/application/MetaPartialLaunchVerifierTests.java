package dev.aidropshipping.metaadsexchange.meta.application;

import com.fasterxml.jackson.databind.*;
import org.junit.jupiter.api.*;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import dev.aidropshipping.metaadsexchange.meta.persistence.*;
import java.time.*;
import java.util.*;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import static org.mockito.Mockito.*;
import static org.mockito.ArgumentMatchers.*;
import static org.assertj.core.api.Assertions.*;

class MetaPartialLaunchVerifierTests {
    final ObjectMapper json=new ObjectMapper();
    final MetaGraphApiClient graph=mock(MetaGraphApiClient.class);
    final MetaAccountCampaignManagementService provider=mock(MetaAccountCampaignManagementService.class);
    final MetaOperationJournal journal=mock(MetaOperationJournal.class);
    final MetaPartialLaunchStore store=mock(MetaPartialLaunchStore.class);
    final MetaAccountEntity account=mock(MetaAccountEntity.class);
    final MetaFullLaunchRequestEntity launch=mock(MetaFullLaunchRequestEntity.class);
    final UUID accountId=UUID.randomUUID(),launchId=UUID.randomUUID(),stepId=UUID.randomUUID();
    final MetaApiRateLimiter limiter=new MetaApiRateLimiter(false,30,10,Duration.ofMinutes(30),Clock.systemUTC(),new io.micrometer.core.instrument.simple.SimpleMeterRegistry());
    final MetaPartialLaunchVerifier verifier=new MetaPartialLaunchVerifier(graph,mock(MetaTokenEncryptionService.class),mock(MetaAssetRepository.class),provider,limiter,journal,store,json);
    Instant updated=Instant.now().minusSeconds(3600);
    String operation="FULL_LAUNCH_AD_CREATE",adSet="200",creative="300";
    boolean corrupt=false;
    String write(Object value) throws Exception {return json.writer().with(SerializationFeature.ORDER_MAP_ENTRIES_BY_KEYS).writeValueAsString(value);}
    @BeforeEach void setup() throws Exception {
        when(account.getId()).thenReturn(accountId);when(account.getOwnerUserId()).thenReturn("owner");when(account.getMetaAccountId()).thenReturn("act_123");
        when(launch.getId()).thenReturn(launchId);when(launch.getStatus()).thenReturn(MetaRequestStatus.FAILED);when(launch.getMetaCampaignId()).thenReturn("100");
        when(launch.getMetaAdSetIdsJson()).thenReturn("{\"Set\":\"200\"}");when(launch.getMetaCreativeIdsJson()).thenReturn("{\"Creative\":\"300\"}");
        var request=Map.of("name","Ad","adSetName","Set","creativeName","Creative");
        String payload=write(Map.of("ads",List.of(request)));when(launch.getPayloadJson()).thenReturn(payload);
        when(journal.list(accountId,"owner","full-launch:"+launchId)).thenAnswer(c->List.of(new MetaOperationJournal.Step(stepId,"ad:0",operation,null,"UNCERTAIN",null,"Unknown",updated,updated)));
        when(store.step(accountId,"owner",launchId,stepId)).thenAnswer(c->{
            String proof=write(Map.of("metaAccountId","act_123","launchPayload",payload,"input",Map.of("request",request,"adSetId",adSet,"creativeId",creative)));
            String hash=HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(write(Map.of("type","FULL_LAUNCH","operation",operation,"country","","targetId","","request",proof)).getBytes(StandardCharsets.UTF_8)));
            return new MetaPartialLaunchStore.StepProof(stepId,"ad:0",operation,"UNCERTAIN",null,corrupt?"bad":hash,proof,"Unknown");
        });
        campaign("PAUSED");sets("200","100","PAUSED");when(provider.listCampaignAds(accountId,"owner","100")).thenReturn(List.of());
    }
    void campaign(String status) throws Exception {when(provider.getCampaign(accountId,"owner","100")).thenReturn(new MetaManagedCampaignSummary("100","Campaign","OUTCOME_SALES",status,status,null,null,null,null,null));}
    void sets(String id,String parent,String status) throws Exception {when(provider.listCampaignAdSets(accountId,"owner","100")).thenReturn(List.of(new MetaAdSetSummary(id,parent,"Set",status,status,null,null,null,null)));}
    @Test void staleAdWithoutVisibleObjectCanOnlyBeAbandonedInsideFullyPausedKnownHierarchy() {
        var report=verifier.closing(account,launch);
        assertThat(report.kind()).isEqualTo("CLOSE_PARTIAL");assertThat(report.observed().get("abandonedUnconfirmedAdSteps")).isEqualTo(List.of(stepId.toString()));
        verifyNoInteractions(graph);verify(launch,never()).closeAfterReview();verify(store).step(accountId,"owner",launchId,stepId);verifyNoMoreInteractions(store);
    }
    @ParameterizedTest @ValueSource(strings={"FULL_LAUNCH_CAMPAIGN_CREATE","FULL_LAUNCH_ADSET_CREATE","FULL_LAUNCH_CREATIVE_CREATE"})
    void unknownParentOrCreativeCannotBeAbandoned(String value) {operation=value;assertThatThrownBy(()->verifier.closing(account,launch)).isInstanceOf(IllegalStateException.class);verifyNoInteractions(provider,graph);}
    @Test void recentWriteCannotBeAbandoned() {updated=Instant.now();assertThatThrownBy(()->verifier.closing(account,launch)).isInstanceOf(IllegalStateException.class);verifyNoInteractions(provider);}
    @Test void pendingRetryCannotBeAbandoned() {when(launch.getNextRetryAt()).thenReturn(Instant.now().plusSeconds(100));assertThatThrownBy(()->verifier.closing(account,launch)).isInstanceOf(IllegalStateException.class);}
    @Test void activeParentCannotBeAbandoned() throws Exception {campaign("ACTIVE");assertThatThrownBy(()->verifier.closing(account,launch)).isInstanceOf(IllegalStateException.class);}
    @Test void activeSetCannotBeAbandoned() throws Exception {sets("200","100","ACTIVE");assertThatThrownBy(()->verifier.closing(account,launch)).isInstanceOf(IllegalStateException.class);}
    @Test void unknownOrReparentedSetCannotBeAbandoned() throws Exception {sets("200","101","PAUSED");assertThatThrownBy(()->verifier.closing(account,launch)).isInstanceOf(IllegalStateException.class);}
    @Test void discoveredUnrecordedAdRequiresBindingInsteadOfAbandoning() throws Exception {
        var ad=mock(MetaAdSummary.class);when(ad.id()).thenReturn("400");when(ad.campaignId()).thenReturn("100");when(ad.adSetId()).thenReturn("200");when(ad.status()).thenReturn("PAUSED");
        when(provider.listCampaignAds(accountId,"owner","100")).thenReturn(List.of(ad));assertThatThrownBy(()->verifier.closing(account,launch)).isInstanceOf(IllegalStateException.class);
    }
    @Test void wrongRecordedParentCannotBeAbandoned() {adSet="201";assertThatThrownBy(()->verifier.closing(account,launch)).isInstanceOf(IllegalStateException.class);verifyNoInteractions(provider);}
    @Test void wrongRecordedCreativeCannotBeAbandoned() {creative="301";assertThatThrownBy(()->verifier.closing(account,launch)).isInstanceOf(IllegalStateException.class);verifyNoInteractions(provider);}
    @Test void corruptedProofCannotBeAbandoned() {corrupt=true;assertThatThrownBy(()->verifier.closing(account,launch)).isInstanceOf(IllegalStateException.class);verifyNoInteractions(provider);}
}
