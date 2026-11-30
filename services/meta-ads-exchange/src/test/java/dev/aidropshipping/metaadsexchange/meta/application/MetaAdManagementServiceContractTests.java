package dev.aidropshipping.metaadsexchange.meta.application;

import com.facebook.ads.sdk.Ad;
import com.facebook.ads.sdk.AdSet;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import dev.aidropshipping.metaadsexchange.automation.domain.CampaignPreset;
import dev.aidropshipping.metaadsexchange.config.meta.MetaBusinessSdkProperties;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAccountEntity;
import dev.aidropshipping.metaadsexchange.web.dto.MetaAdManagementUpdateRequest;
import dev.aidropshipping.metaadsexchange.web.dto.MetaAdSetManagementUpdateRequest;

import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import java.time.Clock;
import java.time.Duration;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class MetaAdManagementServiceContractTests {

    private static final UUID ACCOUNT_ID = UUID.fromString("27412a67-648b-4aaa-b12d-53d5a195810d");

    private final MetaAccountService accountService = mock(MetaAccountService.class);
    private final MetaApiContextFactory contextFactory = mock(MetaApiContextFactory.class);
    private final MetaAccountCampaignManagementService campaignManagementService = mock(MetaAccountCampaignManagementService.class);
    private final MetaGraphApiClient graphApiClient = mock(MetaGraphApiClient.class);
    private final MetaTokenEncryptionService encryptionService = mock(MetaTokenEncryptionService.class);
    private final MetaOperationJournal journal = mock(MetaOperationJournal.class);
    private final MetaCountryCopyService countryCopyService = mock(MetaCountryCopyService.class);
    private final MetaApiRateLimiter rateLimiter = new MetaApiRateLimiter(
            false,
            30,
            10,
            Duration.ofMinutes(30),
            Clock.systemUTC(),
            new SimpleMeterRegistry()
    );
    private final MetaAdManagementService service = new MetaAdManagementService(
            new MetaBusinessSdkProperties(null, null, null, null, null, false, false, true, false, null, 0),
            accountService,
            contextFactory,
            campaignManagementService,
            graphApiClient,
            encryptionService,
            new ObjectMapper(),
            rateLimiter,
            countryCopyService,
            journal
    );

    @BeforeEach
    void delegateRateLimitedGraphApiCallsToLegacyMockMethods() {
        when(graphApiClient.post(any(MetaAccountEntity.class), anyString(), anyString(), anyString(), any()))
                .thenAnswer(invocation -> graphApiClient.post(
                        invocation.getArgument(2),
                        invocation.getArgument(3),
                        invocation.getArgument(4)
                ));
        when(graphApiClient.get(any(MetaAccountEntity.class), anyString(), anyString(), anyString(), any()))
                .thenAnswer(invocation -> graphApiClient.get(
                        invocation.getArgument(2),
                        invocation.getArgument(3),
                        invocation.getArgument(4)
                ));
    }

    @Test
    void pauseAdSetUsesMetaPausedStatusOnTheAdSetObject() throws Exception {
        MetaAdManagementResult result = service.execute(command(MetaAdsCommandType.PAUSE_ADSET, "adset-1", null, null, null, null));

        ArgumentCaptor<MetaAdSetManagementUpdateRequest> request = ArgumentCaptor.captor();
        verify(campaignManagementService).updateAdSet(eq(ACCOUNT_ID), eq("user-1"), eq("adset-1"), request.capture());
        assertThat(result.status()).isEqualTo(MetaAdManagementResult.Status.COMPLETED);
        assertThat(request.getValue().status()).isEqualTo(AdSet.EnumStatus.VALUE_PAUSED.toString());
    }

    @Test
    void pauseAdUsesMetaPausedStatusOnTheAdObject() throws Exception {
        MetaAdManagementResult result = service.execute(command(MetaAdsCommandType.PAUSE_AD, null, "ad-1", null, null, null));

        ArgumentCaptor<MetaAdManagementUpdateRequest> request = ArgumentCaptor.captor();
        verify(campaignManagementService).updateAd(eq(ACCOUNT_ID), eq("user-1"), eq("ad-1"), request.capture());
        assertThat(result.status()).isEqualTo(MetaAdManagementResult.Status.COMPLETED);
        assertThat(request.getValue().status()).isEqualTo(Ad.EnumStatus.VALUE_PAUSED.toString());
    }

    @Test
    void budgetCommandsUpdateAdSetDailyBudgetInMetaCurrencySubunits() throws Exception {
        when(campaignManagementService.getAdSet(ACCOUNT_ID,"user-1","adset-1")).thenReturn(
                new MetaAdSetSummary("adset-1", "campaign-1", "test", "PAUSED", "PAUSED", "2000", null, null, null));
        MetaAdManagementResult result = service.execute(command(MetaAdsCommandType.SET_ADSET_DAILY_BUDGET, "adset-1", null, 2500L, null, null));

        ArgumentCaptor<MetaAdSetManagementUpdateRequest> request = ArgumentCaptor.captor();
        verify(campaignManagementService).updateAdSet(eq(ACCOUNT_ID), eq("user-1"), eq("adset-1"), request.capture());
        assertThat(result.status()).isEqualTo(MetaAdManagementResult.Status.COMPLETED);
        assertThat(request.getValue().dailyBudget()).isEqualTo(2500L);
    }

    @Test
    void budgetDirectionUsesCurrentMetaBudgetAndRejectsOppositeChanges() throws Exception {
        when(campaignManagementService.getAdSet(ACCOUNT_ID,"user-1","adset-1")).thenReturn(
                new MetaAdSetSummary("adset-1", "campaign-1", "test", "PAUSED", "PAUSED", "2000", null, null, null));
        assertThat(service.execute(command(MetaAdsCommandType.CUT_ADSET_DAILY_BUDGET,"adset-1",null,2500L,null,null)).status())
                .isEqualTo(MetaAdManagementResult.Status.REJECTED);
        assertThat(service.execute(command(MetaAdsCommandType.INCREASE_ADSET_DAILY_BUDGET,"adset-1",null,1500L,null,null)).status())
                .isEqualTo(MetaAdManagementResult.Status.REJECTED);
        assertThat(service.execute(command(MetaAdsCommandType.CUT_ADSET_DAILY_BUDGET,"adset-1",null,2000L,null,null)).status())
                .isEqualTo(MetaAdManagementResult.Status.DUPLICATE);
        verify(campaignManagementService, org.mockito.Mockito.never()).updateAdSet(any(),any(),any(),any());
    }

    @Test
    void changedBudgetBetweenClaimAndDispatchCannotTurnTwentyPercentScaleIntoLargeIncrease() throws Exception {
        when(campaignManagementService.getAdSet(ACCOUNT_ID,"user-1","adset-1")).thenReturn(
                new MetaAdSetSummary("adset-1","campaign-1","test","PAUSED","PAUSED","1000",null,null,null));
        var command = new MetaAdsCommand("event","user-1","key",ACCOUNT_ID,MetaAdsCommandType.INCREASE_ADSET_DAILY_BUDGET,
                "test",CampaignPreset.SALES,"adset-1",null,6000L,null,List.of(),"campaign-1",5000L);
        assertThat(service.execute(command).status()).isEqualTo(MetaAdManagementResult.Status.REJECTED);
        verify(campaignManagementService,org.mockito.Mockito.never()).updateAdSet(any(),any(),any(),any());
    }

    @Test
    void unknownOrLifetimeBudgetCannotBeConvertedByAutomation() throws Exception {
        when(campaignManagementService.getAdSet(ACCOUNT_ID,"user-1","adset-1")).thenReturn(
                new MetaAdSetSummary("adset-1", "campaign-1", "test", "PAUSED", "PAUSED", null, "20000", null, null));
        assertThat(service.execute(command(MetaAdsCommandType.INCREASE_ADSET_DAILY_BUDGET,"adset-1",null,2500L,null,null)).status())
                .isEqualTo(MetaAdManagementResult.Status.REJECTED);
        verify(campaignManagementService, org.mockito.Mockito.never()).updateAdSet(any(),any(),any(),any());
    }

    @Test
    void rotateCreativeRequiresAdAndCreativeIdsBeforeCallingMeta() {
        MetaAdManagementResult missingAd = service.execute(command(MetaAdsCommandType.ROTATE_CREATIVE, null, null, null, "creative-1", null));
        MetaAdManagementResult missingCreative = service.execute(command(MetaAdsCommandType.ROTATE_CREATIVE, null, "ad-1", null, null, null));

        assertThat(missingAd.status()).isEqualTo(MetaAdManagementResult.Status.FAILED);
        assertThat(missingAd.message()).contains("Missing adId");
        assertThat(missingCreative.status()).isEqualTo(MetaAdManagementResult.Status.FAILED);
        assertThat(missingCreative.message()).contains("Missing creativeId");
    }

    @Test
    void countryExpansionRequiresCountriesAndExistingCreativeBeforeCallingMeta() {
        MetaAdManagementResult missingCountries = service.execute(command(MetaAdsCommandType.CLONE_WINNER_TO_COUNTRY, null, null, 2500L, "creative-1", List.of()));
        MetaAdManagementResult missingCreative = service.execute(command(MetaAdsCommandType.CLONE_WINNER_TO_COUNTRY, null, null, 2500L, null, List.of("DE")));

        assertThat(missingCountries.status()).isEqualTo(MetaAdManagementResult.Status.FAILED);
        assertThat(missingCountries.message()).contains("Missing countryCodes");
        assertThat(missingCreative.status()).isEqualTo(MetaAdManagementResult.Status.FAILED);
        assertThat(missingCreative.message()).contains("Missing creativeId");
    }

    @Test
    void countryExpansionRejectsInvalidCountryBeforeResolvingMetaAccount() {
        MetaAdManagementResult result = service.execute(command(
                MetaAdsCommandType.CLONE_WINNER_TO_COUNTRY,
                null,
                null,
                2500L,
                "creative-1",
                List.of("Germany")
        ));

        assertThat(result.status()).isEqualTo(MetaAdManagementResult.Status.FAILED);
        assertThat(result.message()).contains("countryCode must be an ISO 3166-1 alpha-2 code");
        verifyNoInteractions(accountService, contextFactory);
    }

    @Test
    void salesCountryExpansionRequiresPixelBeforeCreatingMetaObjects() {
        when(accountService.getForRemoteCall(ACCOUNT_ID, "user-1")).thenReturn(accountWithoutPixel());

        MetaAdManagementResult result = service.execute(command(
                MetaAdsCommandType.CLONE_WINNER_TO_COUNTRY,
                null,
                null,
                2500L,
                "creative-1",
                List.of("DE")
        ));

        assertThat(result.status()).isEqualTo(MetaAdManagementResult.Status.FAILED);
        assertThat(result.message()).contains("pixelId");
        verifyNoInteractions(contextFactory);
    }

    @Test
    void creativeFallbackJournalsPausedHierarchyAndKeepsCampaignAfterLateFailure() throws Exception {
        var account = accountWithPixel();
        when(accountService.getForRemoteCall(ACCOUNT_ID,"user-1")).thenReturn(account);
        var sdkAccount = mock(com.facebook.ads.sdk.AdAccount.class);
        when(contextFactory.adAccountFor(account)).thenReturn(sdkAccount);
        var campaignRequest = mock(com.facebook.ads.sdk.AdAccount.APIRequestCreateCampaign.class, org.mockito.Mockito.RETURNS_SELF);
        var setRequest = mock(com.facebook.ads.sdk.AdAccount.APIRequestCreateAdSet.class, org.mockito.Mockito.RETURNS_SELF);
        var adRequest = mock(com.facebook.ads.sdk.AdAccount.APIRequestCreateAd.class, org.mockito.Mockito.RETURNS_SELF);
        when(sdkAccount.createCampaign()).thenReturn(campaignRequest);
        when(sdkAccount.createAdSet()).thenReturn(setRequest);
        when(sdkAccount.createAd()).thenReturn(adRequest);
        var campaign = mock(com.facebook.ads.sdk.Campaign.class);when(campaign.getId()).thenReturn("fallback-campaign");
        var set1=mock(AdSet.class);when(set1.getId()).thenReturn("set-DE");
        var set2=mock(AdSet.class);when(set2.getId()).thenReturn("set-CZ");
        var ad = mock(Ad.class);when(ad.getId()).thenReturn("ad-DE");
        when(campaignRequest.execute()).thenReturn(campaign);
        when(setRequest.execute()).thenReturn(set1,set2);
        when(adRequest.execute()).thenReturn(ad).thenThrow(new com.facebook.ads.sdk.APIException("provider detail must not leak"));
        var steps=new java.util.ArrayList<String>();
        when(journal.perform(any(),anyString(),anyString(),any(),any(),any(),any())).thenAnswer(call->{
            steps.add(call.getArgument(1));
            java.util.function.Supplier<String> action=call.getArgument(6);return action.get();
        });
        var result=service.execute(command(MetaAdsCommandType.CLONE_WINNER_TO_COUNTRY,null,null,2500L,"creative-1",List.of("DE","CZ")));
        assertThat(result.status()).isEqualTo(MetaAdManagementResult.Status.FAILED);
        assertThat(result.targetId()).isEqualTo("fallback-campaign");
        assertThat(result.message()).doesNotContain("provider detail");
        assertThat(steps).containsExactly("create:campaign","create:set:DE","create:ad:DE","create:set:CZ","create:ad:CZ");
        verify(campaignRequest).setStatus(com.facebook.ads.sdk.Campaign.EnumStatus.VALUE_PAUSED);
        verify(setRequest,org.mockito.Mockito.times(2)).setStatus(AdSet.EnumStatus.VALUE_PAUSED);
        verify(adRequest,org.mockito.Mockito.times(2)).setStatus(Ad.EnumStatus.VALUE_PAUSED);
        verify(setRequest,org.mockito.Mockito.times(2)).setDailyBudget(2500L);
        verify(adRequest).setAdsetId("set-DE");verify(adRequest).setAdsetId("set-CZ");
        verifyNoInteractions(graphApiClient,countryCopyService);
    }

    @Test
    void countryExpansionChecksSourceBeforeDelegatingTheDurableCopy() throws Exception {
        var account = accountWithPixel();
        when(campaignManagementService.getCampaign(ACCOUNT_ID,"user-1","source-campaign-1")).thenReturn(
                new MetaManagedCampaignSummary("source-campaign-1","test","OUTCOME_SALES","PAUSED","PAUSED",null,null,null,null,null));
        when(accountService.getForRemoteCall(ACCOUNT_ID,"user-1")).thenReturn(account);
        var command = new MetaAdsCommand("event-1","user-1","idempotency-key-1",ACCOUNT_ID,
                MetaAdsCommandType.CLONE_WINNER_TO_COUNTRY,"test",CampaignPreset.SALES,"source-set",null,2500L,null,List.of("DE"),"source-campaign-1");
        var expected = MetaAdManagementResult.completed("Copied","copy-1");
        when(countryCopyService.copy(command,account,List.of("DE"))).thenReturn(expected);
        assertThat(service.execute(command)).isEqualTo(expected);
        verify(campaignManagementService).getCampaign(ACCOUNT_ID,"user-1","source-campaign-1");
        verify(countryCopyService).copy(command,account,List.of("DE"));
        verifyNoInteractions(contextFactory,graphApiClient);
    }

    private static MetaAdsCommand command(
            MetaAdsCommandType type,
            String adSetId,
            String adId,
            Long dailyBudget,
            String creativeId,
            List<String> countryCodes
    ) {
        return new MetaAdsCommand(
                "event-1",
                "user-1",
                "idempotency-key-1",
                ACCOUNT_ID,
                type,
                "Meta docs contract campaign",
                CampaignPreset.SALES,
                adSetId,
                adId,
                dailyBudget,
                creativeId,
                countryCodes
        );
    }

    private static MetaAccountEntity accountWithoutPixel() {
        return MetaAccountEntity.create(MetaAccountEntity.MetaAccountCreation.builder()
                .ownerUserId("user-1")
                .name("Sandbox")
                .metaAccountId("act_123")
                .encryptedAccessToken("encrypted-token")
                .build());
    }

    private static MetaAccountEntity accountWithPixel() {
        return MetaAccountEntity.create(MetaAccountEntity.MetaAccountCreation.builder()
                .ownerUserId("user-1")
                .name("Sandbox")
                .metaAccountId("act_123")
                .pixelId("pixel-1")
                .encryptedAccessToken("encrypted-token")
                .build());
    }
}
