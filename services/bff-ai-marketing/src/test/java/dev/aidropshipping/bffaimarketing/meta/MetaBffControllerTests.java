package dev.aidropshipping.bffaimarketing.meta;

import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.core.ParameterizedTypeReference;
import org.springframework.http.HttpStatus;
import org.springframework.web.client.HttpClientErrorException;

import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.argThat;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class MetaBffControllerTests {

    private static final String AUTHORIZATION = "Bearer keycloak-token";
    private static final UUID ACCOUNT_ID = UUID.fromString("27412a67-648b-4aaa-b12d-53d5a195810d");

    private final MetaAdsExchangeClient client = mock(MetaAdsExchangeClient.class);
    private final MetaBffController controller = new MetaBffController(client);

    @Test
    void campaignInsightsForwardsRequestedAdLevelWithoutChangingAccountScope() {
        when(client.get(eq(AUTHORIZATION), any(), any())).thenReturn(List.of());
        controller.campaignInsights(AUTHORIZATION, ACCOUNT_ID, "last_7d", "ad", "2026-09-18", "2026-09-24");
        verify(client).get(eq(AUTHORIZATION),
                eq("/api/meta/accounts/" + ACCOUNT_ID + "/campaign-insights?datePreset=last_7d&level=ad&from=2026-09-18&to=2026-09-24"), any());
        assertThatThrownBy(() -> controller.campaignInsights(AUTHORIZATION, ACCOUNT_ID, "last_7d", "invalid", null, null))
                .isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    void launchRecoveryForwardsScopedReadsWithEncodedKeys() {
        UUID request=UUID.randomUUID();
        when(client.get(eq(AUTHORIZATION),any(),any())).thenReturn(Map.of());
        controller.fullLaunchByKey(AUTHORIZATION,ACCOUNT_ID,"key & product=other");
        controller.fullLaunchHistory(AUTHORIZATION,ACCOUNT_ID,"product & page=99",2,20);
        controller.fullLaunchInspection(AUTHORIZATION,ACCOUNT_ID,request);
        verify(client).getWithUriVariables(eq(AUTHORIZATION),eq("/api/meta/accounts/"+ACCOUNT_ID+"/launch/full/by-key?idempotencyKey={key}"),eq(Map.of("key","key & product=other")),any());
        verify(client).get(eq(AUTHORIZATION),eq("/api/meta/accounts/"+ACCOUNT_ID+"/launch/full?page=2&size=20&productId=product+%26+page%3D99"),any());
        verify(client).get(eq(AUTHORIZATION),eq("/api/meta/accounts/"+ACCOUNT_ID+"/launch/full/"+request+"/inspection"),any());
        verify(client,never()).post(any(),any(),any(),any());
    }
    @Test
    void verificationPreservesIdentityAndAuthorizationAndDisablesCaching() {
        UUID request=UUID.randomUUID();
        when(client.get(eq(AUTHORIZATION),any(),any())).thenReturn(Map.of("requestId",request.toString()));
        var result=controller.fullLaunchVerification(AUTHORIZATION,ACCOUNT_ID,request);
        assertThat(result.getHeaders().getCacheControl()).isEqualTo("no-store");
        assertThat(result.getBody()).containsEntry("requestId",request.toString());
        verify(client).get(eq(AUTHORIZATION),eq("/api/meta/accounts/"+ACCOUNT_ID+"/launch/full/"+request+"/verification"),any());
        org.mockito.Mockito.verifyNoMoreInteractions(client);
    }
    @Test
    void launchResolutionPreservesReviewIdentityReasonAndExplicitAcknowledgement() {
        UUID request=UUID.randomUUID(),review=UUID.randomUUID();
        Map<String,Object> input=Map.of("reviewId",review.toString(),"reason","Sprawdzono i zaakceptowano istniejący wynik.","acceptCurrentState",true);
        when(client.post(eq(AUTHORIZATION),any(),any(),any())).thenReturn(Map.of("reviewId",review.toString()));
        when(client.get(eq(AUTHORIZATION),any(),any())).thenReturn(Map.of());
        assertThat(controller.prepareFullLaunchResolution(AUTHORIZATION,ACCOUNT_ID,request).getHeaders().getCacheControl()).isEqualTo("no-store");
        assertThat(controller.acceptFullLaunchResolution(AUTHORIZATION,ACCOUNT_ID,request,input).getBody()).containsEntry("reviewId",review.toString());
        assertThat(controller.fullLaunchResolution(AUTHORIZATION,ACCOUNT_ID,request).getHeaders().getCacheControl()).isEqualTo("no-store");
        verify(client).post(eq(AUTHORIZATION),eq("/api/meta/accounts/"+ACCOUNT_ID+"/launch/full/"+request+"/resolution/prepare"),eq(Map.of()),any());
        verify(client).post(eq(AUTHORIZATION),eq("/api/meta/accounts/"+ACCOUNT_ID+"/launch/full/"+request+"/resolution/accept"),eq(input),any());
        verify(client).get(eq(AUTHORIZATION),eq("/api/meta/accounts/"+ACCOUNT_ID+"/launch/full/"+request+"/resolution"),any());
        org.mockito.Mockito.verifyNoMoreInteractions(client);
    }
    @Test
    void cancellingUnacceptedLaunchKeepsItsIdentityAndOnlyCallsCancellation() {
        when(client.post(eq(AUTHORIZATION),any(),any(),any())).thenReturn(Map.of());
        controller.cancelUnacceptedFullLaunch(AUTHORIZATION,ACCOUNT_ID,Map.of("name","Draft","productId","product","idempotencyKey","panel-launch:original","publish",false));
        verify(client).post(eq(AUTHORIZATION),eq("/api/meta/accounts/"+ACCOUNT_ID+"/launch/full/cancel-unaccepted"),argThat(body->body instanceof Map<?,?> payload && "panel-launch:original".equals(payload.get("idempotencyKey"))),any());
    }

    @Test
    void launchReadinessReturnsSafeDefaultsForLovableWizard() {
        when(client.get(eq(AUTHORIZATION), eq("/api/meta/accounts/%s".formatted(ACCOUNT_ID)), any()))
                .thenReturn(Map.of(
                        "name", "New Sandbox Ad Account",
                        "metaAccountId", "act_1000000000000011",
                        "status", "ACTIVE",
                        "tokenStatus", "VALID",
                        "pageId", "100000000000006"));
        when(client.get(eq(AUTHORIZATION),eq("/api/meta/accounts/%s/page-promotion".formatted(ACCOUNT_ID)),any()))
                .thenReturn(Map.of("status","ELIGIBLE","metaAccountId","act_1000000000000011","pageId","100000000000006"));
        assertThat(controller.launchReadiness(AUTHORIZATION, ACCOUNT_ID).getHeaders().getCacheControl()).isEqualTo("no-store");

        Map<String, Object> response = controller.launchReadiness(AUTHORIZATION, ACCOUNT_ID).getBody();

        assertThat(response)
                .containsEntry("accountId", ACCOUNT_ID.toString())
                .containsEntry("accountName", "New Sandbox Ad Account")
                .containsEntry("metaAccountId", "act_1000000000000011")
                .containsEntry("canStartWizard", true)
                .containsEntry("blockers", List.of())
                .containsEntry("warnings", List.of());
        assertThat((Map<String, Object>) response.get("safeDefaults"))
                .containsEntry("publish", false)
                .containsEntry("campaignStatus", "PAUSED")
                .containsEntry("adSetStatus", "PAUSED")
                .containsEntry("adStatus", "PAUSED");
        assertThat((List<String>) response.get("supportedCreativeFormats"))
                .contains("SINGLE_IMAGE", "SINGLE_VIDEO", "CAROUSEL", "COLLECTION", "DPA_CATALOG");
    }

    @Test
    void launchReadinessBlocksInvalidAccountAndMissingPageId() {
        when(client.get(eq(AUTHORIZATION), eq("/api/meta/accounts/%s".formatted(ACCOUNT_ID)), any()))
                .thenReturn(Map.of(
                        "name", "Sandbox Meta Account",
                        "metaAccountId", "act_1000000000000011",
                        "status", "ERROR",
                        "tokenStatus", "INVALID"));

        Map<String, Object> response = controller.launchReadiness(AUTHORIZATION, ACCOUNT_ID).getBody();

        assertThat(response).containsEntry("canStartWizard", false);
        assertThat((List<Map<String, Object>>) response.get("blockers"))
                .extracting(blocker -> blocker.get("code"))
                .containsExactly("META_ACCOUNT_NOT_ACTIVE", "META_TOKEN_NOT_VALID", "PAGE_ID_MISSING");
        assertThat((List<Map<String, Object>>) response.get("warnings"))
                .extracting(warning -> warning.get("code"))
                .isEmpty();
    }

    @org.junit.jupiter.params.ParameterizedTest
    @org.junit.jupiter.params.provider.ValueSource(strings={"ABSENT","UNVERIFIED","malformed"})
    void activeValidAccountCannotLaunchWithoutPageVerification(String status) {
        when(client.get(eq(AUTHORIZATION),eq("/api/meta/accounts/%s".formatted(ACCOUNT_ID)),any()))
                .thenReturn(Map.of("status","ACTIVE","tokenStatus","VALID","metaAccountId","act_123","pageId","999"));
        when(client.get(eq(AUTHORIZATION),eq("/api/meta/accounts/%s/page-promotion".formatted(ACCOUNT_ID)),any()))
                .thenReturn(Map.of("status",status,"metaAccountId","act_123","pageId","999"));
        var response=controller.launchReadiness(AUTHORIZATION,ACCOUNT_ID);
        assertThat(response.getBody()).containsEntry("canStartWizard",false);
        assertThat(response.getHeaders().getCacheControl()).isEqualTo("no-store");
        assertThat((List<Map<String,Object>>)response.getBody().get("blockers")).extracting(b->b.get("code"))
                .containsExactly("ABSENT".equals(status)?"PAGE_NOT_PROMOTABLE":"PAGE_PROMOTION_UNVERIFIED");
        verify(client,never()).post(any(),any(),any(),any());
    }
    @Test
    void pageReadFailureAndAccountConfigurationRaceCannotProduceReady() {
        when(client.get(eq(AUTHORIZATION),eq("/api/meta/accounts/%s".formatted(ACCOUNT_ID)),any()))
                .thenReturn(Map.of("status","ACTIVE","tokenStatus","VALID","metaAccountId","act_123","pageId","999"));
        when(client.get(eq(AUTHORIZATION),eq("/api/meta/accounts/%s/page-promotion".formatted(ACCOUNT_ID)),any()))
                .thenThrow(new org.springframework.web.client.ResourceAccessException("private details"));
        assertThat(controller.launchReadiness(AUTHORIZATION,ACCOUNT_ID).getBody()).containsEntry("canStartWizard",false).doesNotContainValue("private details");
        org.mockito.Mockito.doReturn(Map.of("status","ELIGIBLE","metaAccountId","act_456","pageId","999"))
                .when(client).get(eq(AUTHORIZATION),eq("/api/meta/accounts/%s/page-promotion".formatted(ACCOUNT_ID)),any());
        assertThat(controller.launchReadiness(AUTHORIZATION,ACCOUNT_ID).getBody()).containsEntry("canStartWizard",false);
    }

    // Blokada zapytań konta to nie brak dostępu Strony: osobny kod z końcem przerwy.
    @Test
    void rateLimitedPageCheckBlocksReadinessWithItsOwnCodeAndRetryTime() {
        when(client.get(eq(AUTHORIZATION),eq("/api/meta/accounts/%s".formatted(ACCOUNT_ID)),any()))
                .thenReturn(Map.of("status","ACTIVE","tokenStatus","VALID","metaAccountId","act_123","pageId","999"));
        when(client.get(eq(AUTHORIZATION),eq("/api/meta/accounts/%s/page-promotion".formatted(ACCOUNT_ID)),any()))
                .thenReturn(Map.of("status","UNVERIFIED","code","META_RATE_LIMITED","metaAccountId","act_123","pageId","999","retryAt","2026-11-06T12:05:15Z"));
        var body=controller.launchReadiness(AUTHORIZATION,ACCOUNT_ID).getBody();
        assertThat(body).containsEntry("canStartWizard",false);
        assertThat((List<Map<String,Object>>)body.get("blockers")).singleElement()
                .satisfies(b->assertThat(b).containsEntry("code","META_RATE_LIMITED").containsEntry("retryAt","2026-11-06T12:05:15Z"));
    }
    @Test
    void pagePromotionAndAccessPassTheRateLimitEnd() {
        Map<String,Object> throttled=Map.of("status","UNVERIFIED","code","META_RATE_LIMITED","message","Meta chwilowo ogranicza zapytania.","metaAccountId","act_123",
                "pageId","1000000000000002","checkedAt","2026-11-06T11:40:00Z","retryAt","2026-11-06T12:05:15Z");
        when(client.get(eq(AUTHORIZATION),eq("/api/meta/accounts/%s/page-promotion?pageId=1000000000000002".formatted(ACCOUNT_ID)),any())).thenReturn(throttled);
        assertThat(controller.pagePromotion(AUTHORIZATION,ACCOUNT_ID,"1000000000000002").getBody())
                .containsEntry("code","META_RATE_LIMITED").containsEntry("retryAt","2026-11-06T12:05:15Z");
        when(client.post(eq(AUTHORIZATION),eq("/api/meta/accounts/%s/page-access?pageId=1000000000000002".formatted(ACCOUNT_ID)),any(),any())).thenReturn(throttled);
        assertThat(controller.ensurePageAccess(AUTHORIZATION,ACCOUNT_ID,"1000000000000002").getBody())
                .containsEntry("code","META_RATE_LIMITED").containsEntry("retryAt","2026-11-06T12:05:15Z");
    }

    // Panel kampanii: czy Strona marki produktu jest udostępniona do reklam (tylko odczyt).
    @Test
    void pagePromotionForwardsBrandPageReadAndReturnsOnlyStableDiagnosis() {
        when(client.get(eq(AUTHORIZATION),eq("/api/meta/accounts/%s/page-promotion?pageId=1000000000000001".formatted(ACCOUNT_ID)),any()))
                .thenReturn(Map.of("status","ABSENT","code","PAGE_NOT_PROMOTABLE","message","Meta nie udostępnia wybranej strony.","metaAccountId","act_123",
                        "pageId","1000000000000001","checkedAt","2026-10-29T10:00:00Z","providerPayload","private"));
        var response=controller.pagePromotion(AUTHORIZATION,ACCOUNT_ID,"1000000000000001");
        assertThat(response.getHeaders().getCacheControl()).isEqualTo("no-store");
        assertThat(response.getBody()).containsEntry("status","ABSENT").containsEntry("code","PAGE_NOT_PROMOTABLE")
                .containsEntry("pageId","1000000000000001").doesNotContainKey("providerPayload");
        when(client.get(eq(AUTHORIZATION),eq("/api/meta/accounts/%s/page-promotion".formatted(ACCOUNT_ID)),any()))
                .thenReturn(Map.of("status","surprise"));
        assertThat(controller.pagePromotion(AUTHORIZATION,ACCOUNT_ID,null).getBody()).containsEntry("status","UNVERIFIED");
        assertThatThrownBy(()->controller.pagePromotion(AUTHORIZATION,ACCOUNT_ID,"123&pageId=1"))
                .isInstanceOf(org.springframework.web.server.ResponseStatusException.class);
        verify(client,never()).post(any(),any(),any(),any());
    }

    @Test
    void upstreamHttpFailureWrapperBlocksReadinessWithoutMaskingAccountAuthorization() {
        when(client.get(eq(AUTHORIZATION),eq("/api/meta/accounts/%s".formatted(ACCOUNT_ID)),any()))
                .thenReturn(Map.of("status","ACTIVE","tokenStatus","VALID","metaAccountId","act_123","pageId","999"));
        var upstream=new MetaAdsExchangeUpstreamException(HttpStatus.SERVICE_UNAVAILABLE,Map.of("message","private payload"),null);
        when(client.get(eq(AUTHORIZATION),eq("/api/meta/accounts/%s/page-promotion".formatted(ACCOUNT_ID)),any()))
                .thenThrow(upstream);
        var response=controller.launchReadiness(AUTHORIZATION,ACCOUNT_ID);
        assertThat(response.getBody()).containsEntry("canStartWizard",false);
        assertThat(response.getBody().toString()).contains("PAGE_PROMOTION_UNVERIFIED").doesNotContain("private payload");
        assertThat(response.getHeaders().getCacheControl()).isEqualTo("no-store");
        org.mockito.Mockito.doThrow(upstream).when(client).get(eq(AUTHORIZATION),eq("/api/meta/accounts/%s".formatted(ACCOUNT_ID)),any());
        org.assertj.core.api.Assertions.assertThatThrownBy(()->controller.launchReadiness(AUTHORIZATION,ACCOUNT_ID)).isSameAs(upstream);
    }

    @Test
    void commandCenterAggregatesMetaDocsLevelHierarchyForFrontend() {
        Map<String, Object> overview = Map.of("roas", 3.2, "spend", 100);
        List<Map<String, Object>> campaigns = List.of(Map.of("metaCampaignId", "120000000000000001"));
        List<Map<String, Object>> adsets = List.of(Map.of("metaAdsetId", "120000000000000002"));
        Map<String, Object> campaignsPage = Map.of(
                "items", campaigns,
                "page", 0,
                "size", 20,
                "totalElements", 1,
                "totalPages", 1,
                "first", true,
                "last", true);
        Map<String, Object> adsetsPage = Map.of(
                "items", adsets,
                "page", 0,
                "size", 20,
                "totalElements", 1,
                "totalPages", 1,
                "first", true,
                "last", true);
        List<Map<String, Object>> quality = List.of(Map.of("refundAdjustedRoas", 2.7));
        List<Map<String, Object>> cohorts = List.of(Map.of("cohortDate", "2026-06-01"));
        List<Map<String, Object>> recommendations = List.of(Map.of("status", "PENDING_APPROVAL"));

        when(client.get(eq(AUTHORIZATION), eq("/api/meta/accounts/%s/command-center/overview?dateFrom=2026-06-01&dateTo=2026-06-20".formatted(ACCOUNT_ID)), any()))
                .thenReturn(overview);
        when(client.get(eq(AUTHORIZATION), eq("/api/meta/accounts/%s/command-center/campaigns?page=0&size=20".formatted(ACCOUNT_ID)), any()))
                .thenReturn(campaignsPage);
        when(client.get(eq(AUTHORIZATION), eq("/api/meta/accounts/%s/command-center/adsets?page=0&size=20".formatted(ACCOUNT_ID)), any()))
                .thenReturn(adsetsPage);
        when(client.get(eq(AUTHORIZATION), eq("/api/meta/accounts/%s/command-center/quality?dateFrom=2026-06-01&dateTo=2026-06-20".formatted(ACCOUNT_ID)), any()))
                .thenReturn(quality);
        when(client.get(eq(AUTHORIZATION), eq("/api/meta/accounts/%s/command-center/cohorts".formatted(ACCOUNT_ID)), any()))
                .thenReturn(cohorts);
        when(client.get(eq(AUTHORIZATION), eq("/api/meta/accounts/%s/automation/recommendations?status=PENDING_APPROVAL".formatted(ACCOUNT_ID)), any()))
                .thenReturn(recommendations);

        Map<String, Object> response = controller.commandCenter(
                AUTHORIZATION,
                ACCOUNT_ID,
                LocalDate.parse("2026-06-01"),
                LocalDate.parse("2026-06-20"),
                0,
                20,
                0,
                20,
                null,
                null,
                null,
                null,
                null,
                null,
                null);

        assertThat(response)
                .containsEntry("overview", overview)
                .containsEntry("campaigns", campaigns)
                .containsEntry("campaignsPage", campaignsPage)
                .containsEntry("adsets", adsets)
                .containsEntry("adsetsPage", adsetsPage)
                .containsEntry("quality", quality)
                .containsEntry("cohorts", cohorts)
                .containsEntry("pendingRecommendations", recommendations)
                .containsEntry("partialErrors", List.of());
    }

    @Test
    void campaignHierarchyProxiesCachedMetaHierarchy() {
        Map<String, Object> hierarchy = Map.of(
                "campaign", Map.of("id", "campaign-1"),
                "adSets", List.of(Map.of(
                        "adSet", Map.of("id", "adset-1"),
                        "ads", List.of(Map.of(
                                "id", "ad-1",
                                "creative", Map.of("id", "creative-1")
                        ))
                )),
                "unassignedAds", List.of(),
                "adSetCount", 1,
                "adCount", 1,
                "creativeCount", 1);
        when(client.get(
                eq(AUTHORIZATION),
                eq("/api/meta/accounts/%s/campaigns/%s/hierarchy".formatted(ACCOUNT_ID, "campaign-1")),
                any()
        )).thenReturn(hierarchy);

        Map<String, Object> response = controller.campaignHierarchy(AUTHORIZATION, ACCOUNT_ID, "campaign-1");

        assertThat(response).isEqualTo(hierarchy);
    }

    @Test
    void commandCenterReturnsPartialErrorsWhenLiveMetaSectionsAreUnavailable() {
        Map<String, Object> overview = Map.of("roas", 3.2, "spend", 100);
        List<Map<String, Object>> quality = List.of(Map.of("refundAdjustedRoas", 2.7));
        List<Map<String, Object>> cohorts = List.of(Map.of("cohortDate", "2026-06-01"));
        List<Map<String, Object>> recommendations = List.of(Map.of("status", "PENDING_APPROVAL"));
        HttpClientErrorException unavailable = HttpClientErrorException.create(
                HttpStatus.CONFLICT,
                "Conflict",
                org.springframework.http.HttpHeaders.EMPTY,
                "{\"status\":\"INVALID_STATE\"}".getBytes(StandardCharsets.UTF_8),
                StandardCharsets.UTF_8);

        when(client.get(eq(AUTHORIZATION), eq("/api/meta/accounts/%s/command-center/overview?dateFrom=2026-06-01&dateTo=2026-06-20".formatted(ACCOUNT_ID)), any()))
                .thenReturn(overview);
        when(client.get(eq(AUTHORIZATION), eq("/api/meta/accounts/%s/command-center/campaigns?page=0&size=20".formatted(ACCOUNT_ID)), any()))
                .thenThrow(unavailable);
        when(client.get(eq(AUTHORIZATION), eq("/api/meta/accounts/%s/command-center/adsets?page=0&size=20".formatted(ACCOUNT_ID)), any()))
                .thenThrow(unavailable);
        when(client.get(eq(AUTHORIZATION), eq("/api/meta/accounts/%s/command-center/quality?dateFrom=2026-06-01&dateTo=2026-06-20".formatted(ACCOUNT_ID)), any()))
                .thenReturn(quality);
        when(client.get(eq(AUTHORIZATION), eq("/api/meta/accounts/%s/command-center/cohorts".formatted(ACCOUNT_ID)), any()))
                .thenReturn(cohorts);
        when(client.get(eq(AUTHORIZATION), eq("/api/meta/accounts/%s/automation/recommendations?status=PENDING_APPROVAL".formatted(ACCOUNT_ID)), any()))
                .thenReturn(recommendations);

        Map<String, Object> response = controller.commandCenter(
                AUTHORIZATION,
                ACCOUNT_ID,
                LocalDate.parse("2026-06-01"),
                LocalDate.parse("2026-06-20"),
                0,
                20,
                0,
                20,
                null,
                null,
                null,
                null,
                null,
                null,
                null);

        assertThat(response)
                .containsEntry("overview", overview)
                .containsEntry("campaigns", List.of())
                .containsEntry("campaignsPage", Map.of())
                .containsEntry("adsets", List.of())
                .containsEntry("adsetsPage", Map.of())
                .containsEntry("quality", quality)
                .containsEntry("cohorts", cohorts)
                .containsEntry("pendingRecommendations", recommendations);
        assertThat((List<Map<String, Object>>) response.get("partialErrors"))
                .extracting(error -> error.get("section"))
                .containsExactly("campaigns", "adsets");
    }

    @Test
    void dashboardUsesCommandCenterReadModelInsteadOfLiveMetaInsights() {
        List<Map<String, Object>> campaigns = List.of(Map.of("metaCampaignId", "120000000000000001"));
        Map<String, Object> campaignsPage = Map.of(
                "items", campaigns,
                "page", 0,
                "size", 20,
                "totalElements", 1,
                "totalPages", 1,
                "first", true,
                "last", true);
        List<Map<String, Object>> qualityRows = List.of(Map.of("snapshotDate", "2026-06-22", "roas", 2.5));
        when(client.get(eq(AUTHORIZATION), eq("/api/meta/accounts/%s/command-center/campaigns?page=0&size=20".formatted(ACCOUNT_ID)), any()))
                .thenReturn(campaignsPage);
        when(client.get(eq(AUTHORIZATION), eq("/api/meta/accounts/%s/command-center/quality".formatted(ACCOUNT_ID)), any()))
                .thenReturn(qualityRows);

        Map<String, Object> response = controller.dashboard(AUTHORIZATION, ACCOUNT_ID, "last_30d");

        assertThat(response)
                .containsEntry("campaigns", campaigns)
                .containsEntry("insights", qualityRows)
                .containsEntry("source", "command-center-read-model")
                .containsEntry("partialErrors", List.of());
        verify(client, never()).get(
                eq(AUTHORIZATION),
                eq("/api/meta/accounts/%s/campaign-insights?datePreset=last_30d".formatted(ACCOUNT_ID)),
                any());
    }

    @Test
    void pauseAndActivateCampaignUseMetaDocumentedStatusValues() {
        when(client.patch(eq(AUTHORIZATION), any(), any(), any()))
                .thenReturn(Map.of("ok", true));

        controller.pauseCampaign(AUTHORIZATION, ACCOUNT_ID, "120000000000000001");
        controller.activateCampaign(AUTHORIZATION, ACCOUNT_ID, "120000000000000001");

        ArgumentCaptor<Map<String, Object>> bodyCaptor = ArgumentCaptor.captor();
        verify(client, times(2)).patch(
                eq(AUTHORIZATION),
                eq("/api/meta/accounts/%s/campaigns/120000000000000001/status".formatted(ACCOUNT_ID)),
                bodyCaptor.capture(),
                any(ParameterizedTypeReference.class));
        assertThat(bodyCaptor.getAllValues())
                .extracting(body -> body.get("status"))
                .containsExactly("PAUSED", "ACTIVE");
    }

    @Test
    void updateCampaignForwardsOnlyEditableMetaFields() {
        when(client.patch(eq(AUTHORIZATION), any(), any(), any()))
                .thenReturn(Map.of("id", "120000000000000001"));

        controller.updateCampaign(
                AUTHORIZATION,
                ACCOUNT_ID,
                "120000000000000001",
                new MetaBffController.MetaCampaignUpdateRequest(
                        "  STABILIZATOR - edited  ",
                        "paused",
                        500L,
                        null,
                        10000L));

        ArgumentCaptor<Map<String, Object>> bodyCaptor = ArgumentCaptor.captor();
        verify(client).patch(
                eq(AUTHORIZATION),
                eq("/api/meta/accounts/%s/campaigns/120000000000000001".formatted(ACCOUNT_ID)),
                bodyCaptor.capture(),
                any(ParameterizedTypeReference.class));
        assertThat(bodyCaptor.getValue())
                .containsEntry("name", "STABILIZATOR - edited")
                .containsEntry("status", "paused")
                .containsEntry("dailyBudget", 500L)
                .containsEntry("spendCap", 10000L)
                .doesNotContainKey("lifetimeBudget");
    }

    @Test
    void adSetBudgetChangeForwardsDailyBudgetInCurrencySubunits() {
        when(client.patch(eq(AUTHORIZATION), any(), any(), any()))
                .thenReturn(Map.of("dailyBudget", 2500));

        controller.changeAdSetBudget(AUTHORIZATION, ACCOUNT_ID, "120000000000000002", new MetaBffController.BudgetChangeRequest(2500));

        verify(client).patch(
                eq(AUTHORIZATION),
                eq("/api/meta/accounts/%s/adsets/120000000000000002".formatted(ACCOUNT_ID)),
                eq(Map.of("dailyBudget", 2500L)),
                any(ParameterizedTypeReference.class));
    }

    @Test
    void updateAdForwardsEditableAdAndCreativeFields() {
        when(client.patch(eq(AUTHORIZATION), any(), any(), any()))
                .thenReturn(Map.of("id", "1000000000021"));

        controller.updateAd(
                AUTHORIZATION,
                ACCOUNT_ID,
                "1000000000021",
                new MetaBffController.MetaAdUpdateRequest(
                        "  STABILIZATOR - PL - b1 - creative 1asd  ",
                        null,
                        "  StrideFix przywraca swobodę ruchu -test  ",
                        "  STABILIZATORasd  ",
                        "  StrideFixasd  ",
                        "  https://examasdple.com  ",
                        null
                ));

        ArgumentCaptor<Map<String, Object>> bodyCaptor = ArgumentCaptor.captor();
        verify(client).patch(
                eq(AUTHORIZATION),
                eq("/api/meta/accounts/%s/ads/1000000000021".formatted(ACCOUNT_ID)),
                bodyCaptor.capture(),
                any(ParameterizedTypeReference.class));
        assertThat(bodyCaptor.getValue())
                .containsEntry("name", "STABILIZATOR - PL - b1 - creative 1asd")
                .containsEntry("primaryText", "StrideFix przywraca swobodę ruchu -test")
                .containsEntry("headline", "STABILIZATORasd")
                .containsEntry("description", "StrideFixasd")
                .containsEntry("linkUrl", "https://examasdple.com")
                .doesNotContainKey("status")
                .doesNotContainKey("callToActionType");
    }

    @Test
    void targetingSearchForwardsAdinterestTypeAndEncodesQuery() {
        when(client.get(eq(AUTHORIZATION), any(), any()))
                .thenReturn(List.of(Map.of("name", "Running Shoes")));

        List<Map<String, Object>> response = controller.targetingSearch(AUTHORIZATION, ACCOUNT_ID, "adinterest", "running shoes");

        assertThat(response).containsExactly(Map.of("name", "Running Shoes"));
        verify(client).get(
                eq(AUTHORIZATION),
                eq("/api/meta/accounts/%s/targeting/search?type=adinterest&q=running%%20shoes".formatted(ACCOUNT_ID)),
                any(ParameterizedTypeReference.class));
    }

    @Test
    void qualitySnapshotIngestForwardsAttributionAndOrderQualityPayload() {
        Map<String, Object> request = Map.ofEntries(
                Map.entry("snapshotDate", "2026-06-20"),
                Map.entry("metaCampaignId", "120000000000000001"),
                Map.entry("metaAdsetId", "120000000000000002"),
                Map.entry("metaAdId", "120000000000000003"),
                Map.entry("countryCode", "PL"),
                Map.entry("spend", 100),
                Map.entry("attributedRevenue", 300),
                Map.entry("totalRevenue", 350),
                Map.entry("grossMarginRate", 0.45),
                Map.entry("refundRate", 0.03),
                Map.entry("chargebackRate", 0),
                Map.entry("deliveryComplaints", 0),
                Map.entry("supportTickets", 1),
                Map.entry("cashConversionCycleDays", 7));
        when(client.post(eq(AUTHORIZATION), any(), any(), any()))
                .thenReturn(Map.of("id", "snapshot-1"));

        controller.ingestQualitySnapshot(AUTHORIZATION, ACCOUNT_ID, request);

        verify(client).post(
                eq(AUTHORIZATION),
                eq("/api/meta/accounts/%s/quality/snapshots".formatted(ACCOUNT_ID)),
                eq(request),
                any(ParameterizedTypeReference.class));
    }

    @Test
    void qualityRefreshForwardsAccountAuthenticationAndExplicitDailyRange() {
        var request=Map.<String,Object>of("from","2026-09-01","to","2026-09-08");
        when(client.post(eq(AUTHORIZATION),any(),any(),any())).thenReturn(Map.of("snapshots",24));
        assertThat(controller.refreshQuality(AUTHORIZATION,ACCOUNT_ID,request)).containsEntry("snapshots",24);
        verify(client).post(eq(AUTHORIZATION),eq("/api/meta/accounts/%s/quality/refresh".formatted(ACCOUNT_ID)),eq(request),any());
    }

    @Test
    void qualityRefreshAllowsBackendDefaultRangeWithoutInventingMetrics() {
        controller.refreshQuality(AUTHORIZATION,ACCOUNT_ID,null);
        verify(client).post(eq(AUTHORIZATION),eq("/api/meta/accounts/%s/quality/refresh".formatted(ACCOUNT_ID)),eq(Map.of()),any());
    }

    @Test
    void approveRecommendationForwardsIdempotencyAndCreativeRotationInputs() {
        UUID recommendationId = UUID.fromString("11111111-1111-1111-1111-111111111111");
        Map<String, Object> request = Map.of(
                "idempotencyKey", "approve-recommendation-1",
                "dailyBudget", 2500,
                "creativeId", "120000000000000004",
                "countryCodes", List.of("DE", "CZ"));
        when(client.post(eq(AUTHORIZATION), any(), any(), any()))
                .thenReturn(Map.of("status", "COMPLETED"));

        controller.approveRecommendation(AUTHORIZATION, ACCOUNT_ID, recommendationId, request);

        verify(client).post(
                eq(AUTHORIZATION),
                eq("/api/meta/accounts/%s/automation/recommendations/%s/approve".formatted(ACCOUNT_ID, recommendationId)),
                eq(request),
                any(ParameterizedTypeReference.class));
    }

    @Test
    void executionInspectionForwardsOnlyReadWithAuthorizationAndExactScope() {
        UUID recommendationId = UUID.randomUUID();
        String path = "/api/meta/accounts/%s/automation/recommendations/%s/execution".formatted(ACCOUNT_ID, recommendationId);
        Map<String, Object> response = Map.of("execution", Map.of("status", "UNCERTAIN"), "steps", List.of());
        when(client.get(eq(AUTHORIZATION), eq(path), any())).thenReturn(response);
        assertThat(controller.recommendationExecution(AUTHORIZATION, ACCOUNT_ID, recommendationId)).isEqualTo(response);
        verify(client).get(eq(AUTHORIZATION), eq(path), any());
        org.mockito.Mockito.verifyNoMoreInteractions(client);
    }

    @Test
    void automationPolicyEndpointsAreProxiedToMetaAdsExchange() {
        UUID policyId = UUID.fromString("22222222-2222-2222-2222-222222222222");
        Map<String, Object> request = new java.util.LinkedHashMap<>();
        request.put("name", "Safe policy");
        request.put("description", "");
        request.put("policyType", "SAFE_TEST");
        request.put("policyScope", "CAMPAIGN_TYPE");
        request.put("scopeValue", "TEST");
        request.put("enabled", true);
        request.put("maxCpa", 50);
        when(client.get(eq(AUTHORIZATION), any(), any())).thenReturn(List.of(Map.of("id", policyId.toString())));
        when(client.post(eq(AUTHORIZATION), any(), any(), any())).thenReturn(Map.of("id", policyId.toString()));
        when(client.patch(eq(AUTHORIZATION), any(), any(), any())).thenReturn(Map.of("id", policyId.toString()));

        controller.automationPolicies(AUTHORIZATION, ACCOUNT_ID);
        controller.createAutomationPolicy(AUTHORIZATION, ACCOUNT_ID, request);
        controller.updateAutomationPolicy(AUTHORIZATION, ACCOUNT_ID, policyId, request);
        controller.enableAutomationPolicy(AUTHORIZATION, ACCOUNT_ID, policyId);
        controller.disableAutomationPolicy(AUTHORIZATION, ACCOUNT_ID, policyId);
        controller.deleteAutomationPolicy(AUTHORIZATION, ACCOUNT_ID, policyId);

        verify(client).get(
                eq(AUTHORIZATION),
                eq("/api/meta/accounts/%s/automation/policies".formatted(ACCOUNT_ID)),
                any(ParameterizedTypeReference.class));
        verify(client).post(
                eq(AUTHORIZATION),
                eq("/api/meta/accounts/%s/automation/policies".formatted(ACCOUNT_ID)),
                argThat(payload -> {
                    Map<?, ?> normalized = (Map<?, ?>) payload;
                    return normalized.get("name").equals("Safe policy")
                            && normalized.containsKey("description")
                            && normalized.get("description") == null
                            && normalized.get("policyType").equals("SAFE_TEST")
                            && normalized.get("policyScope").equals("CAMPAIGN_TYPE")
                            && normalized.get("scopeValue").equals("TEST")
                            && normalized.get("enabled").equals(true)
                            && normalized.get("maxCpa").equals(50);
                }),
                any(ParameterizedTypeReference.class));
        verify(client).patch(
                eq(AUTHORIZATION),
                eq("/api/meta/accounts/%s/automation/policies/%s".formatted(ACCOUNT_ID, policyId)),
                any(),
                any(ParameterizedTypeReference.class));
        verify(client).post(
                eq(AUTHORIZATION),
                eq("/api/meta/accounts/%s/automation/policies/%s/enable".formatted(ACCOUNT_ID, policyId)),
                eq(Map.of()),
                any(ParameterizedTypeReference.class));
        verify(client).post(
                eq(AUTHORIZATION),
                eq("/api/meta/accounts/%s/automation/policies/%s/disable".formatted(ACCOUNT_ID, policyId)),
                eq(Map.of()),
                any(ParameterizedTypeReference.class));
        verify(client).delete(
                eq(AUTHORIZATION),
                eq("/api/meta/accounts/%s/automation/policies/%s".formatted(ACCOUNT_ID, policyId)),
                any(ParameterizedTypeReference.class));
    }

    @Test
    void assetCreativeAndFullLaunchFlowStaySeparatedLikeMetaMarketingApiObjects() {
        Map<String, Object> uploadRequest = Map.of("storagePath", "creatives/image.png");
        Map<String, Object> creativeRequest = Map.of("assetId", "asset-1", "headline", "Headline");
        Map<String, Object> launchRequest = Map.of(
                "name", "Launch",
                "idempotencyKey", "launch-key-1",
                "adSets", List.of(),
                "creatives", List.of(),
                "ads", List.of());
        when(client.post(eq(AUTHORIZATION), any(), any(), any()))
                .thenReturn(Map.of("ok", true));

        controller.uploadImageFromStorage(AUTHORIZATION, ACCOUNT_ID, uploadRequest);
        controller.createCreative(AUTHORIZATION, ACCOUNT_ID, creativeRequest);
        controller.launchFull(AUTHORIZATION, ACCOUNT_ID, launchRequest);

        verify(client).post(
                eq(AUTHORIZATION),
                eq("/api/meta/accounts/%s/assets/images/upload-from-storage".formatted(ACCOUNT_ID)),
                eq(uploadRequest),
                any(ParameterizedTypeReference.class));
        verify(client).post(
                eq(AUTHORIZATION),
                eq("/api/meta/accounts/%s/creatives".formatted(ACCOUNT_ID)),
                eq(creativeRequest),
                any(ParameterizedTypeReference.class));
        verify(client).post(
                eq(AUTHORIZATION),
                eq("/api/meta/accounts/%s/launch/full".formatted(ACCOUNT_ID)),
                eq(launchRequest),
                any(ParameterizedTypeReference.class));
    }

    @Test
    void fullLaunchAsyncValidateRetryAndInstantExperienceAreExposedForFrontendWizard() {
        UUID requestId = UUID.fromString("22222222-2222-2222-2222-222222222222");
        Map<String, Object> launchRequest = Map.of(
                "name", "DPA Launch",
                "idempotencyKey", "dpa-launch-key-1",
                "campaignType", "DPA",
                "productCatalogId", "120000000000000010",
                "productSetId", "120000000000000011");
        Map<String, Object> instantExperienceRequest = Map.of(
                "name", "Collection",
                "bodyJson", "{\"name\":\"Collection\"}");
        when(client.post(eq(AUTHORIZATION), any(), any(), any()))
                .thenReturn(Map.of("ok", true));
        when(client.get(
                eq(AUTHORIZATION),
                eq("/api/meta/accounts/%s/launch/full/%s".formatted(ACCOUNT_ID, requestId)),
                any()))
                .thenReturn(Map.of("status", "PENDING", "requestId", requestId.toString()));
        when(client.get(
                eq(AUTHORIZATION),
                eq("/api/meta/accounts/%s/instant-experiences".formatted(ACCOUNT_ID)),
                any()))
                .thenReturn(List.of(Map.of("name", "Collection")));

        controller.validateFullLaunch(AUTHORIZATION, ACCOUNT_ID, launchRequest);
        controller.launchFullAsync(AUTHORIZATION, ACCOUNT_ID, launchRequest);
        Map<String, Object> status = controller.fullLaunchStatus(AUTHORIZATION, ACCOUNT_ID, requestId);
        controller.retryFullLaunch(AUTHORIZATION, ACCOUNT_ID, requestId);
        List<Map<String, Object>> experiences = controller.instantExperiences(AUTHORIZATION, ACCOUNT_ID);
        controller.createInstantExperience(AUTHORIZATION, ACCOUNT_ID, instantExperienceRequest);

        assertThat(experiences).containsExactly(Map.of("name", "Collection"));
        assertThat(status)
                .containsEntry("status", "PENDING")
                .containsEntry("requestId", requestId.toString());
        verify(client).post(
                eq(AUTHORIZATION),
                eq("/api/meta/accounts/%s/launch/full/validate".formatted(ACCOUNT_ID)),
                eq(launchRequest),
                any(ParameterizedTypeReference.class));
        verify(client).post(
                eq(AUTHORIZATION),
                eq("/api/meta/accounts/%s/launch/full/async".formatted(ACCOUNT_ID)),
                eq(launchRequest),
                any(ParameterizedTypeReference.class));
        verify(client).get(
                eq(AUTHORIZATION),
                eq("/api/meta/accounts/%s/launch/full/%s".formatted(ACCOUNT_ID, requestId)),
                any(ParameterizedTypeReference.class));
        verify(client).post(
                eq(AUTHORIZATION),
                eq("/api/meta/accounts/%s/launch/full/%s/retry".formatted(ACCOUNT_ID, requestId)),
                eq(null),
                any(ParameterizedTypeReference.class));
        verify(client).get(
                eq(AUTHORIZATION),
                eq("/api/meta/accounts/%s/instant-experiences".formatted(ACCOUNT_ID)),
                any(ParameterizedTypeReference.class));
        verify(client).post(
                eq(AUTHORIZATION),
                eq("/api/meta/accounts/%s/instant-experiences".formatted(ACCOUNT_ID)),
                eq(instantExperienceRequest),
                any(ParameterizedTypeReference.class));
    }

    @Test
    void fullLaunchAsyncNormalizesLegacyLovablePayloadBeforeForwardingToMetaExchange() {
        Map<String, Object> launchRequest = Map.of(
                "name", "STABILIZATOR - test - 2026-06-22",
                "campaignType", "TEST",
                "productId", "b102e14f-0301-4cb1-806b-171bb8170b82",
                "brandId", "30d137e5-2d71-4115-9395-d22304b1e717",
                "publish", false,
                "dailyBudget", 5,
                "countries", List.of("PL"),
                "adSets", List.of(Map.of(
                        "name", "STABILIZATOR - PL",
                        "country", "PL",
                        "dailyBudget", 5,
                        "status", "PAUSED"
                )),
                "creatives", List.of(Map.of(
                        "sourceCreativeId", "2ed34ac4-3b67-44ca-ac4d-f60a54a2ce53",
                        "status", "PAUSED"
                )),
                "ads", List.of(Map.of(
                        "name", "STABILIZATOR - PL - 2ed34ac4",
                        "sourceCreativeId", "2ed34ac4-3b67-44ca-ac4d-f60a54a2ce53",
                        "country", "PL",
                        "status", "PAUSED"
                ))
        );
        when(client.post(eq(AUTHORIZATION), any(), any(), any()))
                .thenReturn(Map.of("status", "PENDING"));

        controller.launchFullAsync(AUTHORIZATION, ACCOUNT_ID, launchRequest);

        ArgumentCaptor<Map<String, Object>> bodyCaptor = ArgumentCaptor.captor();
        verify(client).post(
                eq(AUTHORIZATION),
                eq("/api/meta/accounts/%s/launch/full/async".formatted(ACCOUNT_ID)),
                bodyCaptor.capture(),
                any(ParameterizedTypeReference.class));
        Map<String, Object> body = bodyCaptor.getValue();
        assertThat(body).containsEntry("preset", "TRAFFIC");
        assertThat(body)
                .extracting("idempotencyKey")
                .asString()
                .startsWith("lovable-full-launch-");
        assertThat((List<Map<String, Object>>) body.get("adSets"))
                .singleElement()
                .satisfies(adSet -> assertThat(adSet)
                        .containsEntry("name", "STABILIZATOR - PL")
                        .containsEntry("dailyBudget", 500L)
                        .containsEntry("billingEvent", "IMPRESSIONS")
                        .containsEntry("optimizationGoal", "LINK_CLICKS")
                        .containsEntry("targetingJson", "{\"geo_locations\":{\"countries\":[\"PL\"]}}"));
        assertThat((List<Map<String, Object>>) body.get("creatives"))
                .singleElement()
                .satisfies(creative -> assertThat(creative)
                        .containsEntry("name", "STABILIZATOR - test - 2026-06-22 - creative 1")
                        .containsEntry("assetId", "2ed34ac4-3b67-44ca-ac4d-f60a54a2ce53")
                        .containsEntry("cta", "LEARN_MORE")
                        .containsEntry("format", "SINGLE_IMAGE"));
        assertThat((List<Map<String, Object>>) body.get("ads"))
                .singleElement()
                .satisfies(ad -> assertThat(ad)
                        .containsEntry("name", "STABILIZATOR - PL - 2ed34ac4")
                        .containsEntry("adSetName", "STABILIZATOR - PL")
                        .containsEntry("creativeName", "STABILIZATOR - test - 2026-06-22 - creative 1"));
    }

    @Test
    void fullLaunchAsyncRejectsBudgetBelowMetaPlnMinimumBeforeForwardingToSaga() {
        Map<String, Object> launchRequest = Map.of(
                "name", "STABILIZATOR - test - 2026-06-22",
                "campaignType", "TEST",
                "publish", false,
                "dailyBudget", 1,
                "countries", List.of("PL"),
                "adSets", List.of(Map.of(
                        "name", "STABILIZATOR - PL",
                        "country", "PL",
                        "dailyBudget", 1
                )),
                "creatives", List.of(Map.of(
                        "name", "STABILIZATOR - creative 1",
                        "assetId", "2ed34ac4-3b67-44ca-ac4d-f60a54a2ce53"
                )),
                "ads", List.of(Map.of(
                        "name", "STABILIZATOR - PL - 2ed34ac4",
                        "adSetName", "STABILIZATOR - PL",
                        "creativeName", "STABILIZATOR - creative 1"
                ))
        );

        assertThatThrownBy(() -> controller.launchFullAsync(AUTHORIZATION, ACCOUNT_ID, launchRequest))
                .hasMessageContaining("dailyBudget must be at least 3.70 PLN");

        verify(client, never()).post(
                eq(AUTHORIZATION),
                eq("/api/meta/accounts/%s/launch/full/async".formatted(ACCOUNT_ID)),
                any(),
                any(ParameterizedTypeReference.class));
    }

    @Test
    void conversionsApiOfflineEventsAndDeduplicationAreForwardedWithEventIdSemantics() {
        Map<String, Object> capiRequest = Map.of(
                "eventName", "Purchase",
                "eventId", "purchase-1",
                "value", 50);
        Map<String, Object> offlineBatchRequest = Map.of(
                "events", List.of(Map.of("eventName", "Purchase", "eventId", "offline-1", "value", 50)));
        Instant from = Instant.parse("2026-06-21T00:00:00Z");
        Instant to = Instant.parse("2026-06-21T23:59:59Z");
        when(client.post(eq(AUTHORIZATION), any(), any(), any()))
                .thenReturn(Map.of("status", "SENT"))
                .thenReturn(List.of(Map.of("status", "SENT")));
        when(client.get(eq(AUTHORIZATION), any(), any()))
                .thenReturn(Map.of("duplicateEvents", 0));

        controller.sendConversionEvent(AUTHORIZATION, ACCOUNT_ID, capiRequest);
        controller.sendOfflineConversionBatch(AUTHORIZATION, ACCOUNT_ID, offlineBatchRequest);
        Map<String, Object> report = controller.conversionDeduplication(AUTHORIZATION, ACCOUNT_ID, from, to);

        assertThat(report).containsEntry("duplicateEvents", 0);
        verify(client).post(
                eq(AUTHORIZATION),
                eq("/api/meta/accounts/%s/conversions/events".formatted(ACCOUNT_ID)),
                eq(capiRequest),
                any(ParameterizedTypeReference.class));
        verify(client).post(
                eq(AUTHORIZATION),
                eq("/api/meta/accounts/%s/conversions/offline-events/batch".formatted(ACCOUNT_ID)),
                eq(offlineBatchRequest),
                any(ParameterizedTypeReference.class));
        verify(client).get(
                eq(AUTHORIZATION),
                eq("/api/meta/accounts/%s/conversions/deduplication?from=2026-06-21T00:00:00Z&to=2026-06-21T23:59:59Z".formatted(ACCOUNT_ID)),
                any(ParameterizedTypeReference.class));
    }

    @Test
    void customAudienceLookalikeBatchAndUserUploadAreForwardedToAudienceApi() {
        Map<String, Object> customAudienceRequest = Map.of("name", "Purchasers", "subtype", "CUSTOM");
        Map<String, Object> lookalikeBatchRequest = Map.of(
                "sourceAudienceId", "120000000000000003",
                "countries", List.of("PL", "DE"),
                "ratio", 0.01);
        Map<String, Object> usersRequest = Map.of(
                "schema", List.of("EMAIL"),
                "users", List.of(List.of("client@example.com")));
        when(client.post(eq(AUTHORIZATION), any(), any(), any()))
                .thenReturn(Map.of("id", "120000000000000003"))
                .thenReturn(List.of(Map.of("country", "PL")))
                .thenReturn(Map.of("received", 1));

        controller.createCustomAudience(AUTHORIZATION, ACCOUNT_ID, customAudienceRequest);
        List<Map<String, Object>> lookalikes = controller.createLookalikeAudiencesBatch(AUTHORIZATION, ACCOUNT_ID, lookalikeBatchRequest);
        controller.uploadAudienceUsers(AUTHORIZATION, ACCOUNT_ID, "120000000000000003", usersRequest);

        assertThat(lookalikes).containsExactly(Map.of("country", "PL"));
        verify(client).post(
                eq(AUTHORIZATION),
                eq("/api/meta/accounts/%s/audiences/custom".formatted(ACCOUNT_ID)),
                eq(customAudienceRequest),
                any(ParameterizedTypeReference.class));
        verify(client).post(
                eq(AUTHORIZATION),
                eq("/api/meta/accounts/%s/audiences/lookalike/batch".formatted(ACCOUNT_ID)),
                eq(lookalikeBatchRequest),
                any(ParameterizedTypeReference.class));
        verify(client).post(
                eq(AUTHORIZATION),
                eq("/api/meta/accounts/%s/audiences/120000000000000003/users".formatted(ACCOUNT_ID)),
                eq(usersRequest),
                any(ParameterizedTypeReference.class));
    }

    @Test
    void webhookSubscriptionsAreAvailableThroughBffWithoutExposingPublicWebhookReceiver() {
        Map<String, Object> request = Map.of("object", "ad_account", "fields", List.of("campaigns", "adsets", "ads"));
        when(client.get(eq(AUTHORIZATION), any(), any()))
                .thenReturn(List.of(Map.of("object", "ad_account")));
        when(client.post(eq(AUTHORIZATION), any(), any(), any()))
                .thenReturn(Map.of("status", "SUBSCRIBED"));

        List<Map<String, Object>> subscriptions = controller.webhookSubscriptions(AUTHORIZATION);
        controller.subscribeWebhook(AUTHORIZATION, request);

        assertThat(subscriptions).containsExactly(Map.of("object", "ad_account"));
        verify(client).get(
                eq(AUTHORIZATION),
                eq("/api/meta/webhooks/subscriptions"),
                any(ParameterizedTypeReference.class));
        verify(client).post(
                eq(AUTHORIZATION),
                eq("/api/meta/webhooks/subscriptions"),
                eq(request),
                any(ParameterizedTypeReference.class));
    }

    @Test
    void catalogDpaEndpointsForwardCatalogProductSetFeedAndProductOperations() {
        UUID catalogId = UUID.fromString("33333333-3333-3333-3333-333333333333");
        UUID productSetId = UUID.fromString("44444444-4444-4444-4444-444444444444");
        UUID feedId = UUID.fromString("55555555-5555-5555-5555-555555555555");
        UUID productId = UUID.fromString("66666666-6666-6666-6666-666666666666");
        Map<String, Object> catalogRequest = Map.of("name", "Catalog", "vertical", "commerce");
        Map<String, Object> productSetRequest = Map.of("name", "Winners", "filterJson", "{\"retailer_id\":{\"is_any\":[\"sku-1\"]}}");
        Map<String, Object> feedRequest = Map.of("name", "Daily feed", "scheduleJson", "{\"interval\":\"DAILY\"}");
        Map<String, Object> productBatchRequest = Map.of(
                "requests",
                List.of(Map.of("method", "CREATE", "retailerId", "sku-1")));
        when(client.post(eq(AUTHORIZATION), any(), any(), any()))
                .thenReturn(Map.of("ok", true))
                .thenReturn(Map.of("ok", true))
                .thenReturn(Map.of("ok", true))
                .thenReturn(List.of(Map.of("uploadStatus", "FINISHED")))
                .thenReturn(Map.of("ok", true))
                .thenReturn(Map.of("ok", true))
                .thenReturn(Map.of("ok", true));

        controller.createCatalog(AUTHORIZATION, ACCOUNT_ID, catalogRequest);
        controller.createProductSet(AUTHORIZATION, ACCOUNT_ID, catalogId, productSetRequest);
        controller.createFeed(AUTHORIZATION, ACCOUNT_ID, catalogId, feedRequest);
        controller.pollFeedUploads(AUTHORIZATION, ACCOUNT_ID, catalogId, feedId);
        controller.mutateProductsBatch(AUTHORIZATION, ACCOUNT_ID, catalogId, productBatchRequest);
        controller.syncProduct(AUTHORIZATION, ACCOUNT_ID, catalogId, productId);
        controller.syncProductSet(AUTHORIZATION, ACCOUNT_ID, catalogId, productSetId);

        verify(client).post(
                eq(AUTHORIZATION),
                eq("/api/meta/accounts/%s/catalogs".formatted(ACCOUNT_ID)),
                eq(catalogRequest),
                any(ParameterizedTypeReference.class));
        verify(client).post(
                eq(AUTHORIZATION),
                eq("/api/meta/accounts/%s/catalogs/%s/product-sets".formatted(ACCOUNT_ID, catalogId)),
                eq(productSetRequest),
                any(ParameterizedTypeReference.class));
        verify(client).post(
                eq(AUTHORIZATION),
                eq("/api/meta/accounts/%s/catalogs/%s/feeds".formatted(ACCOUNT_ID, catalogId)),
                eq(feedRequest),
                any(ParameterizedTypeReference.class));
        verify(client).post(
                eq(AUTHORIZATION),
                eq("/api/meta/accounts/%s/catalogs/%s/feeds/%s/uploads/poll".formatted(ACCOUNT_ID, catalogId, feedId)),
                eq(null),
                any(ParameterizedTypeReference.class));
        verify(client).post(
                eq(AUTHORIZATION),
                eq("/api/meta/accounts/%s/catalogs/%s/products/batch".formatted(ACCOUNT_ID, catalogId)),
                eq(productBatchRequest),
                any(ParameterizedTypeReference.class));
        verify(client).post(
                eq(AUTHORIZATION),
                eq("/api/meta/accounts/%s/catalogs/%s/products/%s/sync".formatted(ACCOUNT_ID, catalogId, productId)),
                eq(null),
                any(ParameterizedTypeReference.class));
        verify(client).post(
                eq(AUTHORIZATION),
                eq("/api/meta/accounts/%s/catalogs/%s/product-sets/%s/sync".formatted(ACCOUNT_ID, catalogId, productSetId)),
                eq(null),
                any(ParameterizedTypeReference.class));
    }

    @Test
    void archiveForwardsArchivedStatusInsteadOfDeletingAndAppendAdPassesTheLibrarySelectionThrough() {
        controller.archiveAd(AUTHORIZATION, ACCOUNT_ID, "ad-1");
        controller.archiveAdSet(AUTHORIZATION, ACCOUNT_ID, "adset-1");
        verify(client).patch(eq(AUTHORIZATION), eq("/api/meta/accounts/" + ACCOUNT_ID + "/ads/ad-1/status"), eq(Map.of("status", "ARCHIVED")), any());
        verify(client).patch(eq(AUTHORIZATION), eq("/api/meta/accounts/" + ACCOUNT_ID + "/adsets/adset-1/status"), eq(Map.of("status", "ARCHIVED")), any());

        Map<String, Object> ad = Map.of("name", "GLIMBO-13", "productId", "p-1", "creative", Map.of("libraryCreativeId", "c-1", "format", "SINGLE_VIDEO"));
        controller.appendAd(AUTHORIZATION, ACCOUNT_ID, "adset-1", ad);
        verify(client).post(eq(AUTHORIZATION), eq("/api/meta/accounts/" + ACCOUNT_ID + "/adsets/adset-1/ads"), eq(ad), any());

        Map<String, Object> adSet = Map.of("name", "GLIMBO - DE", "countries", List.of("DE"), "dailyBudget", 3000, "ads", List.of(ad));
        controller.appendAdSet(AUTHORIZATION, ACCOUNT_ID, "camp-1", adSet);
        verify(client).post(eq(AUTHORIZATION), eq("/api/meta/accounts/" + ACCOUNT_ID + "/campaigns/camp-1/adsets"), eq(adSet), any());

        Map<String, Object> opinion = Map.of("action", "PAUSE_AD", "moduleName", "Opinia AI", "metaAdId", "ad-1");
        controller.submitRecommendation(AUTHORIZATION, ACCOUNT_ID, opinion);
        verify(client).post(eq(AUTHORIZATION), eq("/api/meta/accounts/" + ACCOUNT_ID + "/automation/recommendations"), eq(opinion), any());
    }
}
