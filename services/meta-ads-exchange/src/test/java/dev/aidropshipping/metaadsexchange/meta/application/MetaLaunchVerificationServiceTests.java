package dev.aidropshipping.metaadsexchange.meta.application;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.*;
import org.springframework.test.util.ReflectionTestUtils;
import dev.aidropshipping.metaadsexchange.meta.persistence.*;
import dev.aidropshipping.metaadsexchange.web.dto.*;
import java.time.Instant;
import java.util.*;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;
import static org.mockito.ArgumentMatchers.*;

class MetaLaunchVerificationServiceTests {
    final MetaAccountRepository accounts=mock(MetaAccountRepository.class);
    final MetaFullLaunchRequestRepository launches=mock(MetaFullLaunchRequestRepository.class);
    final MetaOperationJournal journal=mock(MetaOperationJournal.class);
    final MetaAccountCampaignManagementService provider=mock(MetaAccountCampaignManagementService.class);
    final ObjectMapper json=new ObjectMapper();
    final MetaLaunchVerificationService service=new MetaLaunchVerificationService(accounts,launches,journal,provider,json,
            new MetaApiRateLimiter(false,30,10,java.time.Duration.ofMinutes(30),java.time.Clock.systemUTC(),new io.micrometer.core.instrument.simple.SimpleMeterRegistry()));
    MetaAccountEntity account;
    MetaFullLaunchRequestEntity row;

    @BeforeEach void setup() throws Exception {
        account=MetaAccountEntity.create(MetaAccountEntity.MetaAccountCreation.builder().name("Account").ownerUserId("owner").metaAccountId("123").encryptedAccessToken("secret-not-in-report").build());
        var payload=new MetaFullLaunchRequest("Campaign",null,"product",null,null,
                List.of(new MetaFullLaunchAdSetRequest(" PL ",5000L,null,null,null,null)),
                List.of(new MetaFullLaunchCreativeRequest("Creative",UUID.randomUUID(),"Title","Body",null,null,"https://example.test")),
                List.of(new MetaFullLaunchAdRequest("Same name"," PL ","Creative"),new MetaFullLaunchAdRequest("Same name"," PL ","Creative")),false,null,null,"key");
        row=MetaFullLaunchRequestEntity.create(MetaFullLaunchRequestEntity.MetaFullLaunchCreation.builder().ownerUserId("owner").metaAccountId(account.getId()).executionMetaAccountId(account.getMetaAccountId()).campaignName("Campaign").payloadJson(json.writeValueAsString(payload)).build());
        row.markCreatedCampaign("100");row.markCreatedAdSets("{\"PL\":\"200\"}");row.markCreatedCreatives("{\"Creative\":\"300\"}");row.markCreatedAds("[\"400\",\"401\"]");row.markFailed(MetaLaunchStep.READBACK,"read failed");
        when(accounts.findByIdAndOwnerUserId(account.getId(),"owner")).thenReturn(Optional.of(account));
        when(launches.findById(row.getId())).thenReturn(Optional.of(row));
        when(journal.list(any(),any(),any())).thenReturn(List.of());
        when(provider.getCampaign(any(),any(),any())).thenReturn(new MetaManagedCampaignSummary("100","Campaign","OUTCOME_TRAFFIC","PAUSED","PAUSED",null,null,null,null,null));
        when(provider.listCampaignAdSets(any(),any(),any())).thenReturn(List.of(new MetaAdSetSummary("200","100","PL","PAUSED","PAUSED","5000",null,null,null)));
        when(provider.listCampaignAds(any(),any(),any())).thenReturn(List.of(ad("401","200","300","PAUSED"),ad("400","200","300","PAUSED")));
    }
    MetaAdSummary ad(String id,String set,String creative,String status) {return new MetaAdSummary(id,"100",set,"Same name",status,status,creative,null,null,null,null,null,null,null);}
    MetaLaunchVerificationService.Report run() throws Exception {return service.verify(account.getId(),"owner",row.getId());}

    @Test void freshReadsCompareExactIdsDespiteDuplicateNamesAndDifferentProviderOrderWithoutMutations() throws Exception {
        Instant before=row.getUpdatedAt();var report=run();
        assertThat(report.differences()).isEmpty();assertThat(report.objects()).hasSize(4);assertThat(report.requestedPublish()).isFalse();
        assertThat(report.startedAt()).isBeforeOrEqualTo(report.observedAt());
        assertThat(row.getUpdatedAt()).isEqualTo(before);assertThat(row.getStatus()).isEqualTo(MetaRequestStatus.FAILED);
        verify(provider).getCampaign(account.getId(),"owner","100");verify(provider).listCampaignAdSets(account.getId(),"owner","100");verify(provider).listCampaignAds(account.getId(),"owner","100");verifyNoMoreInteractions(provider);
        verify(launches,never()).save(any());verify(accounts,never()).save(any());
        assertThat(new ObjectMapper().findAndRegisterModules().writeValueAsString(report)).doesNotContain("secret-not-in-report","payloadJson","https://example.test");
    }
    @Test void exposesChangedCreativeAndParentEvenWhenCountsStillMatch() throws Exception {
        when(provider.listCampaignAds(any(),any(),any())).thenReturn(List.of(ad("400","999","888","PAUSED"),ad("401","200","300","PAUSED")));
        assertThat(run().differences()).extracting(MetaLaunchVerificationService.Difference::code).containsExactly("ADSET_LINK","CREATIVE_LINK");
    }
    @Test void requestedPublicationAndObservedStatusAreSeparate() throws Exception {
        when(provider.listCampaignAds(any(),any(),any())).thenReturn(List.of(ad("400","200","300","ACTIVE"),ad("401","200","300","PAUSED")));
        var difference=run().differences().getFirst();assertThat(difference.code()).isEqualTo("STATUS");assertThat(difference.expected()).isEqualTo("PAUSED");assertThat(difference.actual()).isEqualTo("ACTIVE");
    }
    @Test void missingAndExtraObjectsAreNotMatchedByName() throws Exception {
        when(provider.listCampaignAds(any(),any(),any())).thenReturn(List.of(ad("999","200","300","PAUSED")));
        assertThat(run().differences()).extracting(MetaLaunchVerificationService.Difference::code).containsExactly("UNRECORDED_AD","MISSING_AD","MISSING_AD");
    }
    @Test void legacyAccountIsReportedWithoutBackfill() throws Exception {
        ReflectionTestUtils.setField(row,"executionMetaAccountId",null);
        assertThat(run().differences()).extracting(MetaLaunchVerificationService.Difference::code).contains("LEGACY_ACCOUNT");
        assertThat(row.getExecutionMetaAccountId()).isNull();
    }
    @Test void rebindStopsBeforeProviderRead() {
        ReflectionTestUtils.setField(row,"executionMetaAccountId","old");
        assertThatThrownBy(this::run).hasMessageContaining("Konto Meta zmieniło");verifyNoInteractions(provider);
    }
    @Test void ownerAndLocalAccountIsolationPrecedeProviderAccess() {
        assertThatThrownBy(()->service.verify(account.getId(),"other",row.getId())).isInstanceOf(MetaResourceNotFoundException.class);
        ReflectionTestUtils.setField(row,"metaAccountId",UUID.randomUUID());
        assertThatThrownBy(this::run).isInstanceOf(MetaResourceNotFoundException.class);verifyNoInteractions(provider);
    }
    @Test void absenceOfCampaignIdDoesNotSearchByName() {
        ReflectionTestUtils.setField(row,"metaCampaignId",null);
        assertThatThrownBy(this::run).hasMessageContaining("Brak potwierdzonego identyfikatora");verifyNoInteractions(provider);
    }
    @Test void corruptStoredIdsDoNotProduceSuccess() {
        row.markCreatedAds("not-json");assertThatThrownBy(this::run).hasMessageContaining("Nie można odczytać");verifyNoInteractions(provider);
    }
    @Test void uncertainWriteRemainsUnresolvedDespiteMatchingGraph() throws Exception {
        var step=new MetaOperationJournal.Step(UUID.randomUUID(),"ad:2","FULL_LAUNCH_AD_CREATE",null,"UNCERTAIN",null,null,Instant.now(),Instant.now());
        when(journal.list(any(),any(),any())).thenReturn(List.of(step));
        assertThat(run().differences()).extracting(MetaLaunchVerificationService.Difference::code).containsExactly("UNCONFIRMED_OPERATION");
        verify(journal,times(2)).list(account.getId(),"owner","full-launch:"+row.getId());verifyNoMoreInteractions(journal);
    }
    @Test void revisionChangeDuringProviderReadInvalidatesComparison() throws Exception {
        var changed=MetaFullLaunchRequestEntity.create(MetaFullLaunchRequestEntity.MetaFullLaunchCreation.builder().ownerUserId("owner").metaAccountId(account.getId()).campaignName("Changed").payloadJson("{}").build());
        when(launches.findById(row.getId())).thenReturn(Optional.of(row),Optional.of(changed));
        assertThat(run().differences()).extracting(MetaLaunchVerificationService.Difference::code).contains("CHANGED_DURING_READ");
    }
    @Test void conflictingCreationReceiptIsReportedEvenWhenProviderMatchesRow() throws Exception {
        var step=new MetaOperationJournal.Step(UUID.randomUUID(),"ad:0","FULL_LAUNCH_AD_CREATE",null,"COMPLETED","999",null,Instant.now(),Instant.now());
        when(journal.list(any(),any(),any())).thenReturn(List.of(step));
        var difference=run().differences().getFirst();assertThat(difference.code()).isEqualTo("RECEIPT_CONFLICT");assertThat(difference.expected()).isEqualTo("400");assertThat(difference.actual()).isEqualTo("999");
    }
    @Test void missingRowIdentityRecoveredOnlyFromCampaignReceiptStillReportsOtherMissingLinks() throws Exception {
        ReflectionTestUtils.setField(row,"metaCampaignId",null);row.markCreatedAds(null);
        var step=new MetaOperationJournal.Step(UUID.randomUUID(),"campaign","FULL_LAUNCH_CAMPAIGN_CREATE",null,"COMPLETED","100",null,Instant.now(),Instant.now());
        when(journal.list(any(),any(),any())).thenReturn(List.of(step));
        assertThat(run().differences()).extracting(MetaLaunchVerificationService.Difference::code).contains("MISSING_AD","UNRECORDED_AD","INCOMPLETE_RECORD");
        assertThat(row.getMetaCampaignId()).isNull();
    }
    @Test void upstreamFailureNeverReturnsPartialSuccessOrInvokesWrites() throws Exception {
        when(provider.listCampaignAds(any(),any(),any())).thenThrow(new IllegalStateException("rate limited"));
        assertThatThrownBy(this::run).hasMessage("rate limited");verify(launches,never()).save(any());
    }
}
