package dev.aidropshipping.metaadsexchange.meta.application;

import com.facebook.ads.sdk.APIException;
import com.facebook.ads.sdk.Campaign;
import com.fasterxml.jackson.databind.ObjectMapper;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.NullAndEmptySource;
import org.junit.jupiter.params.provider.ValueSource;
import org.mockito.ArgumentCaptor;
import org.springframework.test.util.ReflectionTestUtils;
import dev.aidropshipping.metaadsexchange.automation.domain.CampaignPreset;
import dev.aidropshipping.metaadsexchange.config.meta.MetaBusinessSdkProperties;
import dev.aidropshipping.metaadsexchange.meta.domain.MetaCreativeFormat;
import dev.aidropshipping.metaadsexchange.meta.domain.MetaCampaignType;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAccountEntity;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAssetEntity;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAssetRepository;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAssetType;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaCreativeEntity;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaCreativeStatus;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaCreativeRepository;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaFullLaunchRequestEntity;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaFullLaunchRequestRepository;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaRequestStatus;
import dev.aidropshipping.metaadsexchange.outbox.application.TransactionalOutboxService;
import dev.aidropshipping.metaadsexchange.web.dto.MetaFullLaunchAdRequest;
import dev.aidropshipping.metaadsexchange.web.dto.MetaFullLaunchAdSetRequest;
import dev.aidropshipping.metaadsexchange.web.dto.MetaFullLaunchCreativeRequest;
import dev.aidropshipping.metaadsexchange.web.dto.MetaFullLaunchRequest;

import java.util.ArrayList;
import java.util.Collection;
import java.util.Map;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

class MetaFullLaunchServiceTests {

    private static final UUID ACCOUNT_ID = UUID.fromString("9a61c623-6283-4b7d-a799-14372e7f0f03");

    private final MetaAccountService accountService = mock(MetaAccountService.class);
    private final MetaAssetRepository assetRepository = mock(MetaAssetRepository.class);
    private final MetaAssetUploadService assetUploadService = mock(MetaAssetUploadService.class);
    private final MetaCreativeRepository creativeRepository = mock(MetaCreativeRepository.class);
    private final MetaFullLaunchRequestRepository launchRequestRepository = mock(MetaFullLaunchRequestRepository.class);
    private final MetaApiContextFactory contextFactory = mock(MetaApiContextFactory.class);
    private final MetaCreativeService creativeService = mock(MetaCreativeService.class);
    private final MetaAccountCampaignManagementService campaignManagementService = mock(MetaAccountCampaignManagementService.class);
    private final MetaCampaignCacheService campaignCacheService = mock(MetaCampaignCacheService.class);
    private final TransactionalOutboxService outboxService = mock(TransactionalOutboxService.class);
    private final MetaApiRateLimiter rateLimiter = new MetaApiRateLimiter(
            false,
            30,
            10,
            Duration.ofMinutes(30),
            Clock.systemUTC(),
            new SimpleMeterRegistry()
    );
    private final MetaPagePromotionService pagePromotion = mock(MetaPagePromotionService.class);
    private final MetaLibraryLaunchBridge libraryBridge = mock(MetaLibraryLaunchBridge.class);
    private final MetaFullLaunchService service = new MetaFullLaunchService(
            accountService,
            assetRepository,
            assetUploadService,
            creativeRepository,
            launchRequestRepository,
            contextFactory,
            creativeService,
            campaignManagementService,
            campaignCacheService,
            outboxService,
            new MetaBusinessSdkProperties(null, null, null, null, null, false, false, true, false, null, 0),
            new ObjectMapper().findAndRegisterModules(),
            new SimpleMeterRegistry(),
            rateLimiter, libraryBridge, passingJournal(), directTransactions(), mock(MetaFullLaunchStatusService.class), pagePromotion
    );

    @org.junit.jupiter.api.BeforeEach
    void lookupSavedIdentity() {
        when(launchRequestRepository.findByIdForExecution(any(UUID.class))).thenAnswer(call ->
                org.mockito.Mockito.mockingDetails(launchRequestRepository).getInvocations().stream()
                        .filter(i -> i.getMethod().getName().equals("save"))
                        .map(i -> (MetaFullLaunchRequestEntity)i.getArgument(0))
                        .filter(row -> row != null && row.getId().equals(call.getArgument(0))).findFirst());
    }

    private static MetaLaunchTransactions directTransactions() {
        return new MetaLaunchTransactions(null,null) {
            @Override public <T> T commit(java.util.function.Supplier<T> action) { return action.get(); }
            @Override public void serializeRequest(String owner, UUID account, String key) {}
        };
    }
    private static MetaFullLaunchJournal passingJournal() {
        var j = mock(MetaFullLaunchJournal.class);
        when(j.create(any(),any(),any(),any(),any(),any())).thenAnswer(call -> call.<MetaFullLaunchJournal.Write>getArgument(5).execute());
        return j;
    }

    @Test
    void finalReadbackWaitsAfterCreationConsumedTheAccountBurst() throws Exception {
        var now = new java.util.concurrent.atomic.AtomicReference<>(Instant.parse("2026-09-10T12:00:00Z"));
        Clock clock = new Clock() {
            public java.time.ZoneId getZone() { return java.time.ZoneOffset.UTC; }
            public Clock withZone(java.time.ZoneId zone) { return this; }
            public Instant instant() { return now.get(); }
        };
        var limiter = new MetaApiRateLimiter(true, 30, 1, Duration.ofMinutes(30), clock, new SimpleMeterRegistry()) {
            @Override void waitForPermit(Duration delay) { now.updateAndGet(time -> time.plus(delay)); }
        };
        ReflectionTestUtils.setField(service, "rateLimiter", limiter);
        var account = account();
        limiter.call(account, "launch.ad.create", () -> "created");
        when(campaignManagementService.getCampaign(account.getId(), "test-user", "campaign"))
                .thenAnswer(call -> limiter.call(account, "campaign.get", () ->
                        new MetaManagedCampaignSummary("campaign", "Campaign", "OUTCOME_TRAFFIC", "PAUSED", "PAUSED", null, null, null, null, null)));
        when(campaignManagementService.listCampaignAdSets(account.getId(), "test-user", "campaign"))
                .thenAnswer(call -> limiter.call(account, "adset.list", List::of));
        when(campaignManagementService.listCampaignAds(account.getId(), "test-user", "campaign"))
                .thenAnswer(call -> limiter.call(account, "ad.list", List::of));
        service.readBackCreatedObjects(account, "test-user", "campaign");
        assertThat(now.get()).isEqualTo(Instant.parse("2026-09-10T12:00:06Z"));
        verify(campaignCacheService).upsertSnapshot(any(), any(), any(), any(), any());
        verify(campaignManagementService, times(1)).getCampaign(account.getId(), "test-user", "campaign");
        assertThatThrownBy(() -> limiter.call(account, "campaign.get", () -> "unscoped"))
                .isInstanceOf(MetaApiRateLimitException.class);
    }

    @Test
    void twelveAdsWaitForCapacityAndDispatchEachOnlyOnceAfterAnExhaustedBurst() throws Exception {
        var now = new java.util.concurrent.atomic.AtomicReference<>(Instant.parse("2026-09-14T12:00:00Z"));
        Clock clock = new Clock() {
            public java.time.ZoneId getZone() { return java.time.ZoneOffset.UTC; }
            public Clock withZone(java.time.ZoneId zone) { return this; }
            public Instant instant() { return now.get(); }
        };
        var limiter = new MetaApiRateLimiter(true,30,1,Duration.ofMinutes(30),clock,new SimpleMeterRegistry()) {
            @Override void waitForPermit(Duration delay) { now.updateAndGet(time -> time.plus(delay)); }
        };
        ReflectionTestUtils.setField(service,"rateLimiter",limiter);
        var account=account();
        limiter.call(account,"creative.create",()->"last-creative");
        var remote=mock(com.facebook.ads.sdk.AdAccount.class);
        var create=mock(com.facebook.ads.sdk.AdAccount.APIRequestCreateAd.class,org.mockito.Answers.RETURNS_SELF);
        when(contextFactory.adAccountFor(account)).thenReturn(remote);
        when(remote.createAd()).thenReturn(create);
        var count=new java.util.concurrent.atomic.AtomicInteger();
        when(create.execute()).thenAnswer(call->{
            var ad=mock(com.facebook.ads.sdk.Ad.class);
            when(ad.getId()).thenReturn("ad-"+count.incrementAndGet());return ad;
        });
        var input=java.util.stream.IntStream.range(0,12).mapToObj(i->new MetaFullLaunchAdRequest("Ad "+i,"set","creative")).toList();
        assertThat(service.createAds(account,input,Map.of("set","set-1"),Map.of("creative","creative-1")))
                .hasSize(12).doesNotHaveDuplicates();
        verify(create,times(12)).execute();
        verify(create,times(12)).setStatus(com.facebook.ads.sdk.Ad.EnumStatus.VALUE_PAUSED);
        assertThat(now.get()).isEqualTo(Instant.parse("2026-09-14T12:00:24Z"));
        // A provider error is never retried by capacity waiting, even after the local burst ran out.
        when(create.execute()).thenThrow(new APIException("provider outcome unknown"));
        assertThatThrownBy(()->service.createAds(account,List.of(input.getFirst()),Map.of("set","set-1"),Map.of("creative","creative-1")))
                .isInstanceOf(APIException.class);
        verify(create,times(13)).execute();
    }

    @Test
    void acceptsLibraryPreflightWithoutClaimingAssetsAlreadyUploaded() {
        var account = account();setupAccountAndSave(account);
        var id = UUID.randomUUID();
        var input = validLaunchRequest(id).withLibraryAssets(Map.of(id,new dev.aidropshipping.metaadsexchange.web.dto.MetaLibraryAssetRequest("https://panel.test/render.jpg",null)));
        assertThat(service.validate(ACCOUNT_ID,"test-user",input).valid()).isTrue();
        verify(libraryBridge).validate(account,input);
        verifyNoInteractions(assetRepository,assetUploadService,contextFactory,creativeService);
    }

    @Test
    void missingPromotablePageBlocksValidationAndAsyncAcceptance() {
        var account=account(); setupAccountAndSave(account);
        var id=UUID.randomUUID();
        var input=validLaunchRequest(id).withLibraryAssets(Map.of(id,new dev.aidropshipping.metaadsexchange.web.dto.MetaLibraryAssetRequest("https://panel.test/render.jpg",null)));
        org.mockito.Mockito.doThrow(new MetaPagePromotionService.Blocked(new MetaPagePromotionService.Result(
                MetaPagePromotionService.Status.ABSENT,account.getMetaAccountId(),account.getPageId(),"PAGE_NOT_PROMOTABLE","Page absent",Instant.now())))
                .when(pagePromotion).requireEligible(account,null);
        when(libraryBridge.snapshot(input)).thenReturn(input);
        assertThat(service.validate(ACCOUNT_ID,"test-user",input).valid()).isFalse();
        assertThatThrownBy(()->service.requestAsync(ACCOUNT_ID,"test-user",input)).isInstanceOf(MetaPagePromotionService.Blocked.class);
        verify(outboxService,never()).enqueue(any(),any(),any(),any(),any());
        verify(libraryBridge,never()).materialize(any(),any(),any());
        verifyNoInteractions(contextFactory,assetUploadService,creativeService);
    }

    @Test
    void workerRechecksPageBeforeAnyLibraryUploadOrCreateAfterAcceptance() {
        var account=account(); setupAccountAndSave(account);
        var id=UUID.randomUUID();
        var input=validLaunchRequest(id).withLibraryAssets(Map.of(id,new dev.aidropshipping.metaadsexchange.web.dto.MetaLibraryAssetRequest("https://panel.test/render.jpg",null)));
        when(libraryBridge.snapshot(input)).thenReturn(input);
        org.mockito.Mockito.doThrow(new MetaPagePromotionService.Blocked(new MetaPagePromotionService.Result(
                MetaPagePromotionService.Status.UNVERIFIED,account.getMetaAccountId(),account.getPageId(),"PAGE_PROMOTION_UNVERIFIED","Read failed",Instant.now())))
                .when(pagePromotion).requireEligible(account,null);
        var result=service.launch(ACCOUNT_ID,"test-user",input);
        assertThat(result.getStatus()).isEqualTo(MetaRequestStatus.FAILED);
        assertThat(result.getCurrentStep()).isEqualTo(dev.aidropshipping.metaadsexchange.meta.persistence.MetaLaunchStep.ACCEPTED);
        assertThat(result.getErrorMessage()).contains("PAGE_PROMOTION_UNVERIFIED");
        assertThat(result.getNextRetryAt()).isNull();
        verify(libraryBridge,never()).materialize(any(),any(),any());
        verifyNoInteractions(contextFactory,assetUploadService,creativeService,campaignManagementService);
    }

    @Test
    void libraryImportFailureCannotLeaveACreatedCampaign() {
        var account = account();setupAccountAndSave(account);var id = UUID.randomUUID();
        var input = validLaunchRequest(id).withLibraryAssets(Map.of(id,new dev.aidropshipping.metaadsexchange.web.dto.MetaLibraryAssetRequest("https://panel.test/render.jpg",null)));
        var pinned = input.withLibraryAssets(Map.of(id,new dev.aidropshipping.metaadsexchange.web.dto.MetaLibraryAssetRequest("https://panel.test/render.jpg","a".repeat(64))));
        when(libraryBridge.snapshot(input)).thenReturn(pinned);
        when(libraryBridge.materialize(account,"test-user",pinned)).thenThrow(new IllegalStateException("Plik nie jest dostępny"));
        var result = service.launch(ACCOUNT_ID,"test-user",input);
        assertThat(result.getStatus()).isEqualTo(MetaRequestStatus.FAILED);
        assertThat(result.getMetaCampaignId()).isNull();
        assertThat(result.getPayloadJson()).contains("a".repeat(64));
        verifyNoInteractions(contextFactory,creativeService,assetUploadService);
    }

    @Test
    void rejectsDuplicateAdSetNamesBeforeCreatingMetaCampaign() {
        MetaAccountEntity account = account();
        setupAccountAndSave(account);

        MetaFullLaunchRequestEntity result = service.launch(
                ACCOUNT_ID,
                "test-user",
                new MetaFullLaunchRequest(
                        "Duplicate adset launch",
                        "brand-1",
                        "product-1",
                        MetaCampaignType.TEST,
                        CampaignPreset.TRAFFIC,
                        List.of(
                                adSet("PL broad"),
                                adSet(" PL broad ")
                        ),
                        List.of(creative(UUID.randomUUID(), "Creative A")),
                        List.of(ad("Ad A", "PL broad", "Creative A"))
                )
        );

        assertThat(result.getStatus()).isEqualTo(MetaRequestStatus.FAILED);
        assertThat(result.getErrorMessage()).contains("Duplicate adSet.name");
        assertThat(result.getNextRetryAt()).isNull();
        verifyNoInteractions(contextFactory, creativeService);
        verify(assetRepository, never()).findByIdAndOwnerUserIdAndMetaAccountId(any(), any(), any());
    }

    @Test
    void rejectsUnknownAdSetReferenceBeforeCreatingMetaCampaign() {
        MetaAccountEntity account = account();
        MetaAssetEntity asset = asset(account);
        setupAccountAndSave(account);
        when(assetRepository.findByIdAndOwnerUserIdAndMetaAccountId(asset.getId(), "test-user", account.getId()))
                .thenReturn(Optional.of(asset));

        MetaFullLaunchRequestEntity result = service.launch(
                ACCOUNT_ID,
                "test-user",
                new MetaFullLaunchRequest(
                        "Unknown adset launch",
                        "brand-1",
                        "product-1",
                        MetaCampaignType.TEST,
                        CampaignPreset.TRAFFIC,
                        List.of(adSet("PL broad")),
                        List.of(creative(asset.getId(), "Creative A")),
                        List.of(ad("Ad A", "Missing adset", "Creative A"))
                )
        );

        assertThat(result.getStatus()).isEqualTo(MetaRequestStatus.FAILED);
        assertThat(result.getErrorMessage()).contains("Unknown adSetName");
        verifyNoInteractions(contextFactory, creativeService);
        verify(creativeRepository, never()).save(any());
    }

    @Test
    void rejectsPendingCreativeAssetBeforeCreatingMetaCampaign() {
        MetaAccountEntity account = account();
        MetaAssetEntity asset = pendingImageAsset(account);
        setupAccountAndSave(account);
        when(assetRepository.findByIdAndOwnerUserIdAndMetaAccountId(asset.getId(), "test-user", account.getId()))
                .thenReturn(Optional.of(asset));

        MetaFullLaunchRequestEntity result = service.launch(
                ACCOUNT_ID,
                "test-user",
                validLaunchRequest(asset.getId())
        );

        assertThat(result.getStatus()).isEqualTo(MetaRequestStatus.FAILED);
        assertThat(result.getErrorMessage()).contains("uploaded Meta asset");
        verifyNoInteractions(contextFactory, creativeService);
        verify(creativeRepository, never()).save(any());
    }

    @Test
    void rejectsVideoCreativeAssetBeforeCreatingMetaCampaign() {
        MetaAccountEntity account = account();
        MetaAssetEntity asset = videoAsset(account);
        setupAccountAndSave(account);
        when(assetRepository.findByIdAndOwnerUserIdAndMetaAccountId(asset.getId(), "test-user", account.getId()))
                .thenReturn(Optional.of(asset));

        MetaFullLaunchRequestEntity result = service.launch(
                ACCOUNT_ID,
                "test-user",
                validLaunchRequest(asset.getId())
        );

        assertThat(result.getStatus()).isEqualTo(MetaRequestStatus.FAILED);
        assertThat(result.getErrorMessage()).contains("nie jest obrazem");
        verifyNoInteractions(contextFactory, creativeService);
        verify(creativeRepository, never()).save(any());
    }

    @Test
    void acceptsVideoCreativeWhenFormatIsSingleVideoAndAccountHasPageId() {
        MetaAccountEntity account = accountWithPage();
        MetaAssetEntity asset = videoAsset(account);
        TestableMetaFullLaunchService launchService = testableService();
        when(accountService.get(ACCOUNT_ID, "test-user")).thenReturn(account);
        when(accountService.getForRemoteCall(ACCOUNT_ID, "test-user")).thenReturn(account);
        when(accountService.getForLaunchExecution(ACCOUNT_ID, "test-user")).thenReturn(account);
        when(accountService.get(account.getId(), "test-user")).thenReturn(account);
        when(accountService.getForRemoteCall(account.getId(), "test-user")).thenReturn(account);
        when(accountService.getForLaunchExecution(account.getId(), "test-user")).thenReturn(account);
        when(assetRepository.findByIdAndOwnerUserIdAndMetaAccountId(asset.getId(), "test-user", account.getId()))
                .thenReturn(Optional.of(asset));
        when(launchRequestRepository.save(any(MetaFullLaunchRequestEntity.class)))
                .thenAnswer(invocation -> invocation.getArgument(0));

        MetaFullLaunchRequestEntity result = launchService.launch(
                ACCOUNT_ID,
                "test-user",
                new MetaFullLaunchRequest(
                        "Video launch",
                        "brand-1",
                        "product-1",
                        MetaCampaignType.TEST,
                        CampaignPreset.TRAFFIC,
                        List.of(adSet("PL broad")),
                        List.of(new MetaFullLaunchCreativeRequest(
                                "Creative A",
                                asset.getId(),
                                "Headline",
                                "Primary text",
                                "Description",
                                "LEARN_MORE",
                                "https://example.com",
                                MetaCreativeFormat.SINGLE_VIDEO,
                                null
                        )),
                        List.of(ad("Ad A", "PL broad", "Creative A"))
                )
        );

        assertThat(result.getStatus()).isEqualTo(MetaRequestStatus.COMPLETED);
        assertThat(launchService.events).contains("createCreatives", "createAds");
    }

    @ParameterizedTest
    @NullAndEmptySource
    @ValueSource(strings = {"{{product.url}}", "{{product.url}}?utm_campaign={{campaign.id}}&utm_content={{ad.id}}"})
    void acceptsDpaLaunchWithCatalogCreativeAndProductSet(String landingUrl) {
        MetaAccountEntity account = accountWithPage();
        TestableMetaFullLaunchService launchService = testableService();
        when(accountService.get(ACCOUNT_ID, "test-user")).thenReturn(account);
        when(accountService.getForRemoteCall(ACCOUNT_ID, "test-user")).thenReturn(account);
        when(accountService.getForLaunchExecution(ACCOUNT_ID, "test-user")).thenReturn(account);
        when(accountService.get(account.getId(), "test-user")).thenReturn(account);
        when(accountService.getForRemoteCall(account.getId(), "test-user")).thenReturn(account);
        when(accountService.getForLaunchExecution(account.getId(), "test-user")).thenReturn(account);
        when(launchRequestRepository.save(any(MetaFullLaunchRequestEntity.class)))
                .thenAnswer(invocation -> invocation.getArgument(0));

        MetaFullLaunchRequestEntity result = launchService.launch(
                ACCOUNT_ID,
                "test-user",
                new MetaFullLaunchRequest(
                        "DPA launch",
                        "brand-1",
                        "product-1",
                        MetaCampaignType.DPA,
                        CampaignPreset.SALES,
                        List.of(adSet("PL product set")),
                        List.of(new MetaFullLaunchCreativeRequest(
                                "Creative A",
                                null,
                                null,
                                null,
                                null,
                                "SHOP_NOW",
                                landingUrl,
                                MetaCreativeFormat.DPA_CATALOG,
                                null
                        )),
                        List.of(ad("Ad A", "PL product set", "Creative A")),
                        false,
                        "catalog-1",
                        "product-set-1"
                )
        );

        assertThat(result.getStatus()).isEqualTo(MetaRequestStatus.COMPLETED);
        assertThat(launchService.events).containsExactly(
                "createCampaign",
                "createAdSets",
                "loadAssets",
                "createCreatives",
                "createAds",
                "readback"
        );
    }

    @ParameterizedTest
    @ValueSource(strings = {"javascript:alert(1)?x={{product.url}}", "{{product.url}}?q=bad value", "{{product.url}"})
    void rejectsInvalidDpaUrlBeforeMetaWrites(String landingUrl) {
        setupAccountAndSave(accountWithPage());
        var request = new MetaFullLaunchRequest(
                "DPA launch", "brand-1", "product-1", MetaCampaignType.DPA, CampaignPreset.SALES,
                List.of(adSet("PL product set")),
                List.of(new MetaFullLaunchCreativeRequest(
                        "Creative A", null, null, null, null, "SHOP_NOW", landingUrl,
                        MetaCreativeFormat.DPA_CATALOG, null)),
                List.of(ad("Ad A", "PL product set", "Creative A")), false, "catalog-1", "product-set-1"
        );

        var validation = service.validate(ACCOUNT_ID, "test-user", request);
        assertThat(validation.valid()).isFalse();
        assertThat(validation.message()).contains("creative.landingUrl");
        var launch = service.launch(ACCOUNT_ID, "test-user", request);
        assertThat(launch.getStatus()).isEqualTo(MetaRequestStatus.FAILED);
        assertThat(launch.getErrorMessage()).contains("creative.landingUrl");
        verifyNoInteractions(contextFactory, creativeService, campaignManagementService, campaignCacheService);
        verify(creativeRepository, never()).save(any());
    }

    @Test
    void validateReturnsValidWithoutMetaWrites() {
        MetaAccountEntity account = account();
        MetaAssetEntity asset = asset(account);
        setupAccountAndSave(account);
        when(assetRepository.findByIdAndOwnerUserIdAndMetaAccountId(asset.getId(), "test-user", account.getId()))
                .thenReturn(Optional.of(asset));

        var result = service.validate(ACCOUNT_ID, "test-user", validLaunchRequest(asset.getId()));

        assertThat(result.valid()).isTrue();
        assertThat(result.message()).contains("verification");
        verifyNoInteractions(contextFactory, creativeService, campaignManagementService, campaignCacheService);
    }

    // Strona marki: reklamy zlecenia idą ze Strony ze zlecenia.
    @Test
    void brandPageFromRequestIsVerifiedAndUsedForEveryCreativeInsteadOfAccountPage() throws Exception {
        MetaAccountEntity account = account();
        MetaAssetEntity asset = asset(account);
        setupAccountAndSave(account);
        when(assetRepository.findByIdAndOwnerUserIdAndMetaAccountId(asset.getId(), "test-user", account.getId()))
                .thenReturn(Optional.of(asset));
        var request = validLaunchRequest(asset.getId()).withPageId("1000000000000001");

        assertThat(service.validate(ACCOUNT_ID, "test-user", request).valid()).isTrue();
        verify(pagePromotion).requireEligible(account, "1000000000000001");
        verify(pagePromotion, never()).requireEligible(account, null);

        when(creativeRepository.save(any(MetaCreativeEntity.class))).thenAnswer(invocation -> invocation.getArgument(0));
        when(creativeService.createMetaCreative(any(), org.mockito.ArgumentMatchers.<List<MetaAssetEntity>>any(), any(MetaCreativeEntity.class)))
                .thenThrow(new APIException("stop after spec"));
        assertThatThrownBy(() -> service.createCreatives(account, "test-user", request.creatives(),
                Map.of("Creative A", List.of(asset)), request)).isInstanceOf(APIException.class);
        ArgumentCaptor<MetaCreativeEntity> captor = ArgumentCaptor.forClass(MetaCreativeEntity.class);
        verify(creativeRepository, times(2)).save(captor.capture());
        var spec = new ObjectMapper().readTree(captor.getAllValues().getFirst().getObjectStorySpecJson());
        assertThat(spec.path("page_id").asText()).isEqualTo("1000000000000001");
        assertThat(captor.getAllValues().getFirst().getObjectStorySpecJson()).doesNotContain("page-1");
    }

    @Test
    void brandPageThatMetaDoesNotExposeBlocksValidationAndAcceptance() {
        MetaAccountEntity account = account();
        MetaAssetEntity asset = asset(account);
        setupAccountAndSave(account);
        when(assetRepository.findByIdAndOwnerUserIdAndMetaAccountId(asset.getId(), "test-user", account.getId()))
                .thenReturn(Optional.of(asset));
        var request = validLaunchRequestWithIdempotency(asset.getId(), "brand-page-key").withPageId("1000000000000001");
        org.mockito.Mockito.doThrow(new MetaPagePromotionService.Blocked(new MetaPagePromotionService.Result(
                MetaPagePromotionService.Status.ABSENT, account.getMetaAccountId(), "1000000000000001", "PAGE_NOT_PROMOTABLE", "Page absent", Instant.now())))
                .when(pagePromotion).requireEligible(account, "1000000000000001");
        var validation = service.validate(ACCOUNT_ID, "test-user", request);
        assertThat(validation.valid()).isFalse();
        assertThat(validation.message()).contains("PAGE_NOT_PROMOTABLE");
        assertThatThrownBy(() -> service.requestAsync(ACCOUNT_ID, "test-user", request)).isInstanceOf(MetaPagePromotionService.Blocked.class);
        verify(outboxService, never()).enqueue(any(), any(), any(), any(), any());
        verifyNoInteractions(contextFactory, creativeService);
    }

    @Test
    void malformedBrandPageIsRejectedBeforePromotionReadOrMetaWrites() {
        MetaAccountEntity account = account();
        MetaAssetEntity asset = asset(account);
        setupAccountAndSave(account);
        when(assetRepository.findByIdAndOwnerUserIdAndMetaAccountId(asset.getId(), "test-user", account.getId()))
                .thenReturn(Optional.of(asset));
        var request = validLaunchRequest(asset.getId()).withPageId("nazwa-marki");
        var validation = service.validate(ACCOUNT_ID, "test-user", request);
        assertThat(validation.valid()).isFalse();
        assertThat(validation.message()).contains("pageId musi być numerycznym identyfikatorem Strony");
        assertThatThrownBy(() -> service.requestAsync(ACCOUNT_ID, "test-user", request)).isInstanceOf(IllegalArgumentException.class);
        verifyNoInteractions(pagePromotion, contextFactory, creativeService, outboxService);
    }

    @Test
    void requestWithoutPageKeepsItsStoredJsonAndAnotherPageCannotReuseTheIdempotencyKey() throws Exception {
        MetaAccountEntity account = account();
        MetaFullLaunchRequest original = validLaunchRequestWithIdempotency(UUID.randomUUID(), "launch-key-1");
        // Bez Strony pole nie trafia do JSON-a: zlecenia przyjęte przed tą zmianą porównują się bez różnic.
        assertThat(json(original)).doesNotContain("pageId");
        assertThat(json(original.withPageId("1000000000000001"))).contains("\"pageId\":\"1000000000000001\"");
        assertThat(new ObjectMapper().findAndRegisterModules().readValue(json(original.withPageId("1000000000000001")), MetaFullLaunchRequest.class).pageId())
                .isEqualTo("1000000000000001");
        MetaFullLaunchRequestEntity existing = fullLaunchEntity(account, original);
        setupAccountAndSave(account);
        when(launchRequestRepository.findByOwnerUserIdAndMetaAccountIdAndIdempotencyKey("test-user", account.getId(), "launch-key-1"))
                .thenReturn(Optional.of(existing));
        assertThat(service.launch(ACCOUNT_ID, "test-user", original)).isSameAs(existing);
        assertThatThrownBy(() -> service.launch(ACCOUNT_ID, "test-user", original.withPageId("1000000000000001")))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("idempotencyKey");
    }

    @Test
    void validateReturnsInvalidForBadLaunchWithoutThrowing() {
        MetaAccountEntity account = account();
        setupAccountAndSave(account);

        var result = service.validate(
                ACCOUNT_ID,
                "test-user",
                new MetaFullLaunchRequest(
                        "Bad launch",
                        "brand-1",
                        "product-1",
                        MetaCampaignType.TEST,
                        CampaignPreset.TRAFFIC,
                        List.of(adSet("PL broad"), adSet(" PL broad ")),
                        List.of(creative(UUID.randomUUID(), "Creative A")),
                        List.of(ad("Ad A", "PL broad", "Creative A"))
                )
        );

        assertThat(result.valid()).isFalse();
        assertThat(result.message()).contains("Duplicate adSet.name");
        verifyNoInteractions(contextFactory, creativeService, campaignManagementService, campaignCacheService);
    }

    @Test
    void validateAcceptsSourceAssetFromAnotherAccountWithoutMetaUpload() {
        MetaAccountEntity account = account();
        MetaAccountEntity sourceAccount = account();
        MetaAssetEntity sourceAsset = asset(sourceAccount);
        when(accountService.get(ACCOUNT_ID, "test-user")).thenReturn(account);
        when(accountService.getForRemoteCall(ACCOUNT_ID, "test-user")).thenReturn(account);
        when(accountService.getForLaunchExecution(ACCOUNT_ID, "test-user")).thenReturn(account);
        when(accountService.get(account.getId(), "test-user")).thenReturn(account);
        when(accountService.getForRemoteCall(account.getId(), "test-user")).thenReturn(account);
        when(accountService.getForLaunchExecution(account.getId(), "test-user")).thenReturn(account);
        when(assetRepository.findByIdAndOwnerUserIdAndMetaAccountId(sourceAsset.getId(), "test-user", account.getId()))
                .thenReturn(Optional.empty());
        when(assetRepository.findByIdAndOwnerUserId(sourceAsset.getId(), "test-user"))
                .thenReturn(Optional.of(sourceAsset));

        var result = service.validate(
                ACCOUNT_ID,
                "test-user",
                validLaunchRequest(sourceAsset.getId())
        );

        assertThat(result.valid()).isTrue();
        verify(assetRepository).findByIdAndOwnerUserIdAndMetaAccountId(
                sourceAsset.getId(),
                "test-user",
                account.getId()
        );
        verify(assetRepository).findByIdAndOwnerUserId(sourceAsset.getId(), "test-user");
        verifyNoInteractions(assetUploadService);
        verify(launchRequestRepository, never()).save(any());
        verifyNoInteractions(contextFactory, creativeService, campaignManagementService, campaignCacheService, outboxService);
    }

    @Test
    void launchLoadAssetsMaterializesSourceAssetForSelectedAccountWhenMissing() {
        MetaAccountEntity account = account();
        UUID sourceAssetId = UUID.fromString("2ed34ac4-3b67-44ca-ac4d-f60a54a2ce53");
        MetaAssetEntity uploadedForAccount = asset(account);
        when(assetRepository.findByIdAndOwnerUserIdAndMetaAccountId(sourceAssetId, "test-user", account.getId()))
                .thenReturn(Optional.empty());
        when(assetUploadService.ensureUploadedForAccount(account, "test-user", sourceAssetId))
                .thenReturn(uploadedForAccount);

        Map<String, List<MetaAssetEntity>> result = service.loadAssets(
                account,
                "test-user",
                List.of(creative(sourceAssetId, "Creative A"))
        );

        assertThat(result).containsEntry("Creative A", List.of(uploadedForAccount));
        verify(assetUploadService).ensureUploadedForAccount(account, "test-user", sourceAssetId);
    }

    @Test
    void asyncRequestStoresRequestAndEnqueuesFullLaunchEventWithoutMetaWrites() {
        MetaAccountEntity account = account();
        MetaAssetEntity asset = asset(account);
        setupAccountAndSave(account);
        when(assetRepository.findByIdAndOwnerUserIdAndMetaAccountId(asset.getId(), "test-user", account.getId()))
                .thenReturn(Optional.of(asset));

        MetaFullLaunchRequestEntity result = service.requestAsync(ACCOUNT_ID, "test-user", validLaunchRequest(asset.getId()));

        assertThat(result.getStatus()).isEqualTo(MetaRequestStatus.PENDING);
        verify(outboxService).enqueue(
                org.mockito.ArgumentMatchers.eq("MetaFullLaunchRequest"),
                org.mockito.ArgumentMatchers.eq(result.getId().toString()),
                org.mockito.ArgumentMatchers.eq("test-user"),
                org.mockito.ArgumentMatchers.eq(MetaFullLaunchService.FULL_LAUNCH_EVENT_TYPE),
                org.mockito.ArgumentMatchers.contains(result.getId().toString())
        );
        verifyNoInteractions(contextFactory, creativeService, campaignManagementService, campaignCacheService);
    }

    @Test
    void asyncRequestHashesLongIdempotencyKeyBeforePersisting() {
        MetaAccountEntity account = account();
        MetaAssetEntity asset = asset(account);
        setupAccountAndSave(account);
        when(assetRepository.findByIdAndOwnerUserIdAndMetaAccountId(asset.getId(), "test-user", account.getId()))
                .thenReturn(Optional.of(asset));
        ArgumentCaptor<MetaFullLaunchRequestEntity> savedRequest =
                ArgumentCaptor.forClass(MetaFullLaunchRequestEntity.class);
        String longIdempotencyKey = "lovable-" + "campaign-blocks-".repeat(30);

        service.requestAsync(
                ACCOUNT_ID,
                "test-user",
                validLaunchRequestWithIdempotency(asset.getId(), longIdempotencyKey)
        );

        verify(launchRequestRepository, times(1)).save(savedRequest.capture());
        assertThat(savedRequest.getValue().getIdempotencyKey())
                .startsWith("sha256:")
                .hasSizeLessThanOrEqualTo(255);
        assertThat(savedRequest.getValue().getPayloadJson()).doesNotContain(longIdempotencyKey);
    }

    @Test
    void getRequestReturnsOnlyOwnerScopedAccountRequestForFrontendPolling() throws Exception {
        MetaAccountEntity account = account();
        MetaFullLaunchRequestEntity existing = fullLaunchEntity(account, validLaunchRequest(UUID.randomUUID()));
        when(launchRequestRepository.findById(existing.getId())).thenReturn(Optional.of(existing));

        MetaFullLaunchRequestEntity result = service.getRequest(existing.getMetaAccountId(), "test-user", existing.getId());

        assertThat(result).isSameAs(existing);
    }

    @Test
    void getRequestHidesRequestFromDifferentOwnerOrAccount() throws Exception {
        MetaAccountEntity account = account();
        MetaFullLaunchRequestEntity existing = fullLaunchEntity(account, validLaunchRequest(UUID.randomUUID()));
        when(launchRequestRepository.findById(existing.getId())).thenReturn(Optional.of(existing));

        assertThatThrownBy(() -> service.getRequest(UUID.randomUUID(), "test-user", existing.getId()))
                .isInstanceOf(MetaResourceNotFoundException.class)
                .hasMessageContaining("Meta full launch request not found");
        assertThatThrownBy(() -> service.getRequest(existing.getMetaAccountId(), "other-user", existing.getId()))
                .isInstanceOf(MetaResourceNotFoundException.class)
                .hasMessageContaining("Meta full launch request not found");
    }

    @Test
    void launchWithSameIdempotencyKeyReturnsExistingRequestWithoutMetaWrites() throws Exception {
        MetaAccountEntity account = account();
        MetaFullLaunchRequest request = validLaunchRequestWithIdempotency(UUID.randomUUID(), "launch-key-1");
        MetaFullLaunchRequestEntity existing = fullLaunchEntity(account, request);
        when(accountService.get(ACCOUNT_ID, "test-user")).thenReturn(account);
        when(accountService.getForRemoteCall(ACCOUNT_ID, "test-user")).thenReturn(account);
        when(accountService.getForLaunchExecution(ACCOUNT_ID, "test-user")).thenReturn(account);
        when(accountService.get(account.getId(), "test-user")).thenReturn(account);
        when(accountService.getForRemoteCall(account.getId(), "test-user")).thenReturn(account);
        when(accountService.getForLaunchExecution(account.getId(), "test-user")).thenReturn(account);
        when(launchRequestRepository.findByOwnerUserIdAndMetaAccountIdAndIdempotencyKey(
                "test-user",
                account.getId(),
                "launch-key-1"
        )).thenReturn(Optional.of(existing));

        MetaFullLaunchRequestEntity result = service.launch(ACCOUNT_ID, "test-user", request);

        assertThat(result).isSameAs(existing);
        verify(launchRequestRepository, never()).save(any());
        verifyNoInteractions(contextFactory, creativeService, campaignManagementService, campaignCacheService);
    }

    @Test
    void launchNormalizesIdempotencyKeyBeforePayloadComparison() throws Exception {
        MetaAccountEntity account = account();
        MetaFullLaunchRequest storedRequest = validLaunchRequestWithIdempotency(UUID.randomUUID(), "launch-key-1");
        MetaFullLaunchRequest replayRequest = validLaunchRequestWithIdempotency(
                storedRequest.creatives().getFirst().assetId(),
                " launch-key-1 "
        );
        MetaFullLaunchRequestEntity existing = fullLaunchEntity(account, storedRequest);
        when(accountService.get(ACCOUNT_ID, "test-user")).thenReturn(account);
        when(accountService.getForRemoteCall(ACCOUNT_ID, "test-user")).thenReturn(account);
        when(accountService.getForLaunchExecution(ACCOUNT_ID, "test-user")).thenReturn(account);
        when(accountService.get(account.getId(), "test-user")).thenReturn(account);
        when(accountService.getForRemoteCall(account.getId(), "test-user")).thenReturn(account);
        when(accountService.getForLaunchExecution(account.getId(), "test-user")).thenReturn(account);
        when(launchRequestRepository.findByOwnerUserIdAndMetaAccountIdAndIdempotencyKey(
                "test-user",
                account.getId(),
                "launch-key-1"
        )).thenReturn(Optional.of(existing));

        MetaFullLaunchRequestEntity result = service.launch(ACCOUNT_ID, "test-user", replayRequest);

        assertThat(result).isSameAs(existing);
        verify(launchRequestRepository, never()).save(any());
        verifyNoInteractions(contextFactory, creativeService, campaignManagementService, campaignCacheService);
    }

    @Test
    void launchRejectsSameIdempotencyKeyWithDifferentPayload() throws Exception {
        MetaAccountEntity account = account();
        MetaFullLaunchRequest original = validLaunchRequestWithIdempotency(UUID.randomUUID(), "launch-key-1");
        MetaFullLaunchRequest changed = new MetaFullLaunchRequest(
                "Changed launch",
                "brand-1",
                "product-1",
                MetaCampaignType.TEST,
                CampaignPreset.TRAFFIC,
                List.of(adSet("PL broad")),
                original.creatives(),
                List.of(ad("Ad A", "PL broad", "Creative A")),
                false,
                null,
                null,
                "launch-key-1"
        );
        MetaFullLaunchRequestEntity existing = fullLaunchEntity(account, original);
        when(accountService.get(ACCOUNT_ID, "test-user")).thenReturn(account);
        when(accountService.getForRemoteCall(ACCOUNT_ID, "test-user")).thenReturn(account);
        when(accountService.getForLaunchExecution(ACCOUNT_ID, "test-user")).thenReturn(account);
        when(accountService.get(account.getId(), "test-user")).thenReturn(account);
        when(accountService.getForRemoteCall(account.getId(), "test-user")).thenReturn(account);
        when(accountService.getForLaunchExecution(account.getId(), "test-user")).thenReturn(account);
        when(launchRequestRepository.findByOwnerUserIdAndMetaAccountIdAndIdempotencyKey(
                "test-user",
                account.getId(),
                "launch-key-1"
        )).thenReturn(Optional.of(existing));

        assertThatThrownBy(() -> service.launch(ACCOUNT_ID, "test-user", changed))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("idempotencyKey");
        verify(launchRequestRepository, never()).save(any());
        verifyNoInteractions(contextFactory, creativeService, campaignManagementService, campaignCacheService);
    }

    @Test
    void retryAsyncAllowsTimedOutProcessingRequest() throws Exception {
        MetaAccountEntity account = account();
        MetaFullLaunchRequest request = validLaunchRequestWithIdempotency(UUID.randomUUID(), "launch-key-1");
        MetaFullLaunchRequestEntity existing = fullLaunchEntity(account, request);
        existing.markStep(dev.aidropshipping.metaadsexchange.meta.persistence.MetaLaunchStep.CREATE_ADS);
        ReflectionTestUtils.setField(existing, "updatedAt", Instant.now().minusSeconds(16 * 60));
        when(launchRequestRepository.findByIdForExecution(existing.getId())).thenReturn(Optional.of(existing));

        MetaFullLaunchRequestEntity result = service.retryAsync(existing.getMetaAccountId(), existing.getId(), "test-user");

        assertThat(result).isSameAs(existing);
        verify(outboxService).enqueue(
                org.mockito.ArgumentMatchers.eq("MetaFullLaunchRequest"),
                org.mockito.ArgumentMatchers.eq(existing.getId().toString()),
                org.mockito.ArgumentMatchers.eq("test-user"),
                org.mockito.ArgumentMatchers.eq(MetaFullLaunchService.FULL_LAUNCH_EVENT_TYPE),
                org.mockito.ArgumentMatchers.contains(existing.getId().toString())
        );
    }

    @Test
    void retryAsyncRejectsFailedRequestWithCreatedObjectsUntilCompensationCompletes() throws Exception {
        MetaAccountEntity account = account();
        MetaFullLaunchRequest request = validLaunchRequestWithIdempotency(UUID.randomUUID(), "launch-key-1");
        MetaFullLaunchRequestEntity existing = fullLaunchEntity(account, request);
        existing.markCreatedCampaign("campaign-1");
        existing.markFailed(dev.aidropshipping.metaadsexchange.meta.persistence.MetaLaunchStep.CREATE_ADSETS, "ad set failed");
        when(launchRequestRepository.findByIdForExecution(existing.getId())).thenReturn(Optional.of(existing));

        assertThatThrownBy(() -> service.retryAsync(existing.getMetaAccountId(), existing.getId(), "test-user"))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("compensation");
        verifyNoInteractions(outboxService);
    }

    @Test
    void rejectsMalformedAdSetTargetingBeforeCreatingMetaCampaign() {
        MetaAccountEntity account = account();
        setupAccountAndSave(account);

        MetaFullLaunchRequestEntity result = service.launch(
                ACCOUNT_ID,
                "test-user",
                new MetaFullLaunchRequest(
                        "Malformed targeting launch",
                        "brand-1",
                        "product-1",
                        MetaCampaignType.TEST,
                        CampaignPreset.TRAFFIC,
                        List.of(new MetaFullLaunchAdSetRequest(
                                "PL broad",
                                5000L,
                                "IMPRESSIONS",
                                "LINK_CLICKS",
                                "{\"geo_locations\":{\"countries\":[\"PL\"]}",
                                null
                        )),
                        List.of(creative(UUID.randomUUID(), "Creative A")),
                        List.of(ad("Ad A", "PL broad", "Creative A"))
                )
        );

        assertThat(result.getStatus()).isEqualTo(MetaRequestStatus.FAILED);
        assertThat(result.getErrorMessage()).contains("adSet.targetingJson must be valid JSON");
        verifyNoInteractions(contextFactory, creativeService);
        verify(assetRepository, never()).findByIdAndOwnerUserIdAndMetaAccountId(any(), any(), any());
    }

    @Test
    void rejectsNonObjectPromotedObjectBeforeCreatingMetaCampaign() {
        MetaAccountEntity account = account();
        setupAccountAndSave(account);

        MetaFullLaunchRequestEntity result = service.launch(
                ACCOUNT_ID,
                "test-user",
                new MetaFullLaunchRequest(
                        "Bad promoted object launch",
                        "brand-1",
                        "product-1",
                        MetaCampaignType.TEST,
                        CampaignPreset.SALES,
                        List.of(new MetaFullLaunchAdSetRequest(
                                "PL broad",
                                5000L,
                                "IMPRESSIONS",
                                "OFFSITE_CONVERSIONS",
                                "{\"geo_locations\":{\"countries\":[\"PL\"]}}",
                                "[]"
                        )),
                        List.of(creative(UUID.randomUUID(), "Creative A")),
                        List.of(ad("Ad A", "PL broad", "Creative A"))
                )
        );

        assertThat(result.getStatus()).isEqualTo(MetaRequestStatus.FAILED);
        assertThat(result.getErrorMessage()).contains("adSet.promotedObjectJson must be a JSON object");
        verifyNoInteractions(contextFactory, creativeService);
        verify(assetRepository, never()).findByIdAndOwnerUserIdAndMetaAccountId(any(), any(), any());
    }

    @Test
    void rejectsInvalidCreativeLandingUrlBeforeCreatingMetaCampaign() {
        MetaAccountEntity account = account();
        setupAccountAndSave(account);

        MetaFullLaunchRequestEntity result = service.launch(
                ACCOUNT_ID,
                "test-user",
                new MetaFullLaunchRequest(
                        "Bad creative URL launch",
                        "brand-1",
                        "product-1",
                        MetaCampaignType.TEST,
                        CampaignPreset.TRAFFIC,
                        List.of(adSet("PL broad")),
                        List.of(new MetaFullLaunchCreativeRequest(
                                "Creative A",
                                UUID.randomUUID(),
                                "Headline",
                                "Primary text",
                                "Description",
                                "LEARN_MORE",
                                "/relative-url"
                        )),
                        List.of(ad("Ad A", "PL broad", "Creative A"))
                )
        );

        assertThat(result.getStatus()).isEqualTo(MetaRequestStatus.FAILED);
        assertThat(result.getErrorMessage()).contains("creative.landingUrl");
        verifyNoInteractions(contextFactory, creativeService);
        verify(assetRepository, never()).findByIdAndOwnerUserIdAndMetaAccountId(any(), any(), any());
        verify(creativeRepository, never()).save(any());
    }

    @Test
    void marksCreativeFailedWhenMetaRejectsCreativeCreate() throws Exception {
        MetaAccountEntity account = account();
        MetaAssetEntity asset = asset(account);
        MetaFullLaunchCreativeRequest creativeRequest = creative(asset.getId(), "Creative A");
        when(creativeRepository.save(any(MetaCreativeEntity.class)))
                .thenAnswer(invocation -> invocation.getArgument(0));
        when(creativeService.createMetaCreative(
                any(),
                org.mockito.ArgumentMatchers.<List<MetaAssetEntity>>any(),
                any(MetaCreativeEntity.class)
        ))
                .thenThrow(new APIException("meta creative failed"));

        assertThatThrownBy(() -> service.createCreatives(
                account,
                "test-user",
                List.of(creativeRequest),
                Map.of("Creative A", List.of(asset)),
                validLaunchRequest(asset.getId())
        ))
                .isInstanceOf(APIException.class)
                .hasMessageContaining("meta creative failed");

        ArgumentCaptor<MetaCreativeEntity> captor = ArgumentCaptor.forClass(MetaCreativeEntity.class);
        verify(creativeRepository, times(2)).save(captor.capture());
        MetaCreativeEntity failedCreative = captor.getAllValues().getLast();
        assertThat(failedCreative.getStatus()).isEqualTo(MetaCreativeStatus.FAILED);
        assertThat(failedCreative.getErrorMessage()).contains("meta creative failed");
        assertThat(failedCreative.getObjectStorySpecJson()).contains("\"page_id\"");
    }

    @Test
    void publishTrueActivatesCreatedObjectsOnlyAfterAdsAreCreated() {
        MetaAccountEntity account = account();
        MetaAssetEntity asset = asset(account);
        TestableMetaFullLaunchService launchService = testableService();
        when(accountService.get(ACCOUNT_ID, "test-user")).thenReturn(account);
        when(accountService.getForRemoteCall(ACCOUNT_ID, "test-user")).thenReturn(account);
        when(accountService.getForLaunchExecution(ACCOUNT_ID, "test-user")).thenReturn(account);
        when(accountService.get(account.getId(), "test-user")).thenReturn(account);
        when(accountService.getForRemoteCall(account.getId(), "test-user")).thenReturn(account);
        when(accountService.getForLaunchExecution(account.getId(), "test-user")).thenReturn(account);
        when(assetRepository.findByIdAndOwnerUserIdAndMetaAccountId(asset.getId(), "test-user", account.getId()))
                .thenReturn(Optional.of(asset));
        when(launchRequestRepository.save(any(MetaFullLaunchRequestEntity.class)))
                .thenAnswer(invocation -> invocation.getArgument(0));

        MetaFullLaunchRequestEntity result = launchService.launch(
                ACCOUNT_ID,
                "test-user",
                new MetaFullLaunchRequest(
                        "Published launch",
                        "brand-1",
                        "product-1",
                        MetaCampaignType.TEST,
                        CampaignPreset.TRAFFIC,
                        List.of(adSet("PL broad")),
                        List.of(creative(asset.getId(), "Creative A")),
                        List.of(ad("Ad A", "PL broad", "Creative A")),
                        true
                )
        );

        assertThat(result.getStatus()).isEqualTo(MetaRequestStatus.COMPLETED);
        assertThat(result.getMetaCampaignId()).isEqualTo("campaign-1");
        assertThat(launchService.events).containsExactly(
                "createCampaign",
                "createAdSets",
                "loadAssets",
                "createCreatives",
                "createAds",
                "publish",
                "readback"
        );
        assertThat(launchService.publishedCampaignId).isEqualTo("campaign-1");
        assertThat(launchService.publishedAdSetIds).containsExactly("adset-1");
        assertThat(launchService.publishedAdIds).containsExactly("ad-1");
    }

    @Test
    void publishDefaultsToFalseSoFullLaunchCanStayPausedForReview() {
        MetaAccountEntity account = account();
        MetaAssetEntity asset = asset(account);
        TestableMetaFullLaunchService launchService = testableService();
        when(accountService.get(ACCOUNT_ID, "test-user")).thenReturn(account);
        when(accountService.getForRemoteCall(ACCOUNT_ID, "test-user")).thenReturn(account);
        when(accountService.getForLaunchExecution(ACCOUNT_ID, "test-user")).thenReturn(account);
        when(accountService.get(account.getId(), "test-user")).thenReturn(account);
        when(accountService.getForRemoteCall(account.getId(), "test-user")).thenReturn(account);
        when(accountService.getForLaunchExecution(account.getId(), "test-user")).thenReturn(account);
        when(assetRepository.findByIdAndOwnerUserIdAndMetaAccountId(asset.getId(), "test-user", account.getId()))
                .thenReturn(Optional.of(asset));
        when(launchRequestRepository.save(any(MetaFullLaunchRequestEntity.class)))
                .thenAnswer(invocation -> invocation.getArgument(0));

        MetaFullLaunchRequestEntity result = launchService.launch(
                ACCOUNT_ID,
                "test-user",
                validLaunchRequest(asset.getId())
        );

        assertThat(result.getStatus()).isEqualTo(MetaRequestStatus.COMPLETED);
        assertThat(launchService.events).containsExactly(
                "createCampaign",
                "createAdSets",
                "loadAssets",
                "createCreatives",
                "createAds",
                "readback"
        );
        assertThat(launchService.publishedCampaignId).isNull();
    }

    @Test
    void failedLaunchCompensatesAlreadyCreatedMetaObjects() {
        MetaAccountEntity account = account();
        MetaAssetEntity asset = asset(account);
        TestableMetaFullLaunchService launchService = testableService();
        launchService.failOnCreateAds = true;
        when(accountService.get(ACCOUNT_ID, "test-user")).thenReturn(account);
        when(accountService.getForRemoteCall(ACCOUNT_ID, "test-user")).thenReturn(account);
        when(accountService.getForLaunchExecution(ACCOUNT_ID, "test-user")).thenReturn(account);
        when(accountService.get(account.getId(), "test-user")).thenReturn(account);
        when(accountService.getForRemoteCall(account.getId(), "test-user")).thenReturn(account);
        when(accountService.getForLaunchExecution(account.getId(), "test-user")).thenReturn(account);
        when(assetRepository.findByIdAndOwnerUserIdAndMetaAccountId(asset.getId(), "test-user", account.getId()))
                .thenReturn(Optional.of(asset));
        when(launchRequestRepository.save(any(MetaFullLaunchRequestEntity.class)))
                .thenAnswer(invocation -> invocation.getArgument(0));

        MetaFullLaunchRequestEntity result = launchService.launch(
                ACCOUNT_ID,
                "test-user",
                validLaunchRequest(asset.getId())
        );

        assertThat(result.getStatus()).isEqualTo(MetaRequestStatus.FAILED);
        assertThat(result.getCurrentStep()).isEqualTo(dev.aidropshipping.metaadsexchange.meta.persistence.MetaLaunchStep.CREATE_ADS);
        assertThat(result.getMetaCampaignId()).isEqualTo("campaign-1");
        assertThat(result.getMetaAdSetIdsJson()).contains("adset-1");
        assertThat(result.getMetaCreativeIdsJson()).contains("creative-1");
        assertThat(result.getCompensationStatus())
                .isEqualTo(dev.aidropshipping.metaadsexchange.meta.persistence.MetaLaunchCompensationStatus.COMPLETED);
        assertThat(result.getNextRetryAt()).isNotNull();
        assertThat(result.getRetryMessage()).contains("Scheduled retry");
        assertThat(launchService.compensatedCampaignId).isEqualTo("campaign-1");
        assertThat(launchService.compensatedAdSetIds).containsExactly("adset-1");
        assertThat(launchService.compensatedAdIds).isEmpty();
    }

    @Test
    void executeAcceptedResumesFromStoredMetaObjectIdsWithoutRecreatingEarlierSteps() throws Exception {
        MetaAccountEntity account = account();
        MetaAssetEntity asset = asset(account);
        MetaFullLaunchRequest request = validLaunchRequestWithIdempotency(asset.getId(), "launch-key-1");
        MetaFullLaunchRequestEntity existing = fullLaunchEntity(account, request);
        existing.markCreatedCampaign("campaign-1");
        existing.markCreatedAdSets(json(Map.of("PL broad", "adset-1")));
        existing.markCreatedCreatives(json(Map.of("Creative A", "creative-1")));
        existing.markFailed(dev.aidropshipping.metaadsexchange.meta.persistence.MetaLaunchStep.CREATE_ADS, "ad create failed");
        existing.markCompensationCompleted("paused existing objects");
        TestableMetaFullLaunchService launchService = testableService();
        when(launchRequestRepository.findByIdForExecution(existing.getId())).thenReturn(Optional.of(existing));
        when(accountService.get(account.getId(), "test-user")).thenReturn(account);
        when(accountService.getForRemoteCall(account.getId(), "test-user")).thenReturn(account);
        when(accountService.getForLaunchExecution(account.getId(), "test-user")).thenReturn(account);
        when(assetRepository.findByIdAndOwnerUserIdAndMetaAccountId(asset.getId(), "test-user", account.getId()))
                .thenReturn(Optional.of(asset));
        when(launchRequestRepository.save(any(MetaFullLaunchRequestEntity.class)))
                .thenAnswer(invocation -> invocation.getArgument(0));

        launchService.retryAsync(account.getId(), existing.getId(), "test-user");
        MetaFullLaunchRequestEntity result = launchService.executeAccepted(existing.getId());

        assertThat(result.getStatus()).isEqualTo(MetaRequestStatus.COMPLETED);
        assertThat(result.getMetaCampaignId()).isEqualTo("campaign-1");
        assertThat(result.getMetaAdIdsJson()).contains("ad-1");
        assertThat(launchService.events).containsExactly("createAds", "readback");
    }

    @Test void retryCannotCrossAccountScope() throws Exception {
        var existing=fullLaunchEntity(account(),validLaunchRequest(UUID.randomUUID()));
        when(launchRequestRepository.findByIdForExecution(existing.getId())).thenReturn(Optional.of(existing));
        assertThatThrownBy(()->service.retryAsync(UUID.randomUUID(),existing.getId(),existing.getOwnerUserId())).isInstanceOf(MetaResourceNotFoundException.class);
        verifyNoInteractions(outboxService);
    }

    @Test
    void enqueueDueRetriesRequeuesRequestAndIncrementsRetryAttempts() throws Exception {
        MetaAccountEntity account = account();
        MetaFullLaunchRequest request = validLaunchRequestWithIdempotency(UUID.randomUUID(), "launch-key-1");
        MetaFullLaunchRequestEntity existing = fullLaunchEntity(account, request);
        existing.markFailed(dev.aidropshipping.metaadsexchange.meta.persistence.MetaLaunchStep.CREATE_CAMPAIGN, "temporary failure");
        existing.scheduleRetry(Instant.now().minusSeconds(1), "retry now");
        when(launchRequestRepository.findDueRetries(
                any(Instant.class),
                org.mockito.ArgumentMatchers.eq(3),
                any()
        )).thenReturn(List.of(existing));

        int enqueued = service.enqueueDueRetries(3, 25);

        assertThat(enqueued).isEqualTo(1);
        assertThat(existing.getRetryAttempts()).isEqualTo(1);
        assertThat(existing.getNextRetryAt()).isNull();
        assertThat(existing.getLastRetryAt()).isNotNull();
        verify(outboxService).enqueue(
                org.mockito.ArgumentMatchers.eq("MetaFullLaunchRequest"),
                org.mockito.ArgumentMatchers.eq(existing.getId().toString()),
                org.mockito.ArgumentMatchers.eq("test-user"),
                org.mockito.ArgumentMatchers.eq(MetaFullLaunchService.FULL_LAUNCH_EVENT_TYPE),
                org.mockito.ArgumentMatchers.contains(existing.getId().toString())
        );
    }

    private void setupAccountAndSave(MetaAccountEntity account) {
        when(accountService.get(ACCOUNT_ID, "test-user")).thenReturn(account);
        when(accountService.getForRemoteCall(ACCOUNT_ID, "test-user")).thenReturn(account);
        when(accountService.getForLaunchExecution(ACCOUNT_ID, "test-user")).thenReturn(account);
        when(accountService.get(account.getId(), "test-user")).thenReturn(account);
        when(accountService.getForRemoteCall(account.getId(), "test-user")).thenReturn(account);
        when(accountService.getForLaunchExecution(account.getId(), "test-user")).thenReturn(account);
        when(launchRequestRepository.save(any(MetaFullLaunchRequestEntity.class)))
                .thenAnswer(invocation -> invocation.getArgument(0));
    }

    private static MetaFullLaunchRequest validLaunchRequest(UUID assetId) {
        return new MetaFullLaunchRequest(
                "Valid launch",
                "brand-1",
                "product-1",
                MetaCampaignType.TEST,
                CampaignPreset.TRAFFIC,
                List.of(adSet("PL broad")),
                List.of(creative(assetId, "Creative A")),
                List.of(ad("Ad A", "PL broad", "Creative A"))
        );
    }

    private static MetaFullLaunchRequest validLaunchRequestWithIdempotency(UUID assetId, String idempotencyKey) {
        return new MetaFullLaunchRequest(
                "Valid launch",
                "brand-1",
                "product-1",
                MetaCampaignType.TEST,
                CampaignPreset.TRAFFIC,
                List.of(adSet("PL broad")),
                List.of(creative(assetId, "Creative A")),
                List.of(ad("Ad A", "PL broad", "Creative A")),
                false,
                null,
                null,
                idempotencyKey
        );
    }

    private static MetaFullLaunchRequestEntity fullLaunchEntity(
            MetaAccountEntity account,
            MetaFullLaunchRequest request
    ) throws Exception {
        return MetaFullLaunchRequestEntity.create(MetaFullLaunchRequestEntity.MetaFullLaunchCreation.builder()
                .ownerUserId("test-user")
                .metaAccountId(account.getId())
                .executionMetaAccountId(account.getMetaAccountId())
                .executionConfigurationJson(MetaLaunchConfiguration.describe(account))
                .executionCredentialFingerprint(MetaLaunchConfiguration.credentialFingerprint(account))
                .campaignName(request.name())
                .productId(request.productId())
                .brandId(request.brandId())
                .idempotencyKey(request.idempotencyKey())
                .campaignType(request.campaignType())
                .preset(request.preset())
                .payloadJson(new ObjectMapper().findAndRegisterModules().writeValueAsString(request))
                .build());
    }

    private static String json(Object value) throws Exception {
        return new ObjectMapper().findAndRegisterModules().writeValueAsString(value);
    }

    private static MetaFullLaunchAdSetRequest adSet(String name) {
        return new MetaFullLaunchAdSetRequest(
                name,
                5000L,
                "IMPRESSIONS",
                "LINK_CLICKS",
                "{\"geo_locations\":{\"countries\":[\"PL\"]}}",
                null
        );
    }

    private static MetaFullLaunchCreativeRequest creative(UUID assetId, String name) {
        return new MetaFullLaunchCreativeRequest(
                name,
                assetId,
                "Headline",
                "Primary text",
                "Description",
                "LEARN_MORE",
                "https://example.com"
        );
    }

    private static MetaFullLaunchAdRequest ad(String name, String adSetName, String creativeName) {
        return new MetaFullLaunchAdRequest(name, adSetName, creativeName);
    }

    private static MetaAccountEntity account() {
        return MetaAccountEntity.create(MetaAccountEntity.MetaAccountCreation.builder()
                .ownerUserId("test-user")
                .name("Sandbox")
                .metaAccountId("act_1000000000000011")
                .pageId("page-1")
                .encryptedAccessToken("encrypted-token")
                .build());
    }

    private static MetaAccountEntity accountWithPage() {
        return MetaAccountEntity.create(MetaAccountEntity.MetaAccountCreation.builder()
                .ownerUserId("test-user")
                .name("Sandbox")
                .metaAccountId("act_1000000000000011")
                .pageId("page-1")
                .encryptedAccessToken("encrypted-token")
                .build());
    }

    private static MetaAssetEntity asset(MetaAccountEntity account) {
        MetaAssetEntity asset = MetaAssetEntity.create(MetaAssetEntity.MetaAssetCreation.builder()
                .ownerUserId("test-user")
                .metaAccountId(account.getId())
                .storagePath("creative/image.png")
                .originalFilename("image.png")
                .mimeType("image/png")
                .sizeBytes(1024L)
                .type(MetaAssetType.IMAGE)
                .build());
        asset.markUploaded("image-hash", null);
        return asset;
    }

    private static MetaAssetEntity pendingImageAsset(MetaAccountEntity account) {
        return MetaAssetEntity.create(MetaAssetEntity.MetaAssetCreation.builder()
                .ownerUserId("test-user")
                .metaAccountId(account.getId())
                .storagePath("creative/image.png")
                .originalFilename("image.png")
                .mimeType("image/png")
                .sizeBytes(1024L)
                .type(MetaAssetType.IMAGE)
                .build());
    }

    private static MetaAssetEntity videoAsset(MetaAccountEntity account) {
        MetaAssetEntity asset = MetaAssetEntity.create(MetaAssetEntity.MetaAssetCreation.builder()
                .ownerUserId("test-user")
                .metaAccountId(account.getId())
                .storagePath("creative/video.mp4")
                .originalFilename("video.mp4")
                .mimeType("video/mp4")
                .sizeBytes(2048L)
                .type(MetaAssetType.VIDEO)
                .build());
        asset.markUploaded(null, "video-id");
        return asset;
    }

    private TestableMetaFullLaunchService testableService() {
        return new TestableMetaFullLaunchService(
                accountService,
                assetRepository,
                assetUploadService,
                creativeRepository,
                launchRequestRepository,
                contextFactory,
                creativeService
        );
    }

    private static class TestableMetaFullLaunchService extends MetaFullLaunchService {

        private final List<String> events = new ArrayList<>();
        private String publishedCampaignId;
        private List<String> publishedAdSetIds = List.of();
        private List<String> publishedAdIds = List.of();
        private boolean failOnCreateAds;
        private String compensatedCampaignId;
        private List<String> compensatedAdSetIds = List.of();
        private List<String> compensatedAdIds = List.of();

        TestableMetaFullLaunchService(
                MetaAccountService accountService,
                MetaAssetRepository assetRepository,
                MetaAssetUploadService assetUploadService,
                MetaCreativeRepository creativeRepository,
                MetaFullLaunchRequestRepository launchRequestRepository,
                MetaApiContextFactory contextFactory,
                MetaCreativeService creativeService
        ) {
            super(
                    accountService,
                    assetRepository,
                    assetUploadService,
                    creativeRepository,
                    launchRequestRepository,
                    contextFactory,
                    creativeService,
                    mock(MetaAccountCampaignManagementService.class),
                    mock(MetaCampaignCacheService.class),
                    mock(TransactionalOutboxService.class),
                    new MetaBusinessSdkProperties(null, null, null, null, null, false, false, true, false, null, 0),
                    new ObjectMapper().findAndRegisterModules(),
                    new SimpleMeterRegistry(),
                    new MetaApiRateLimiter(
                            false,
                            30,
                            10,
                            Duration.ofMinutes(30),
                            Clock.systemUTC(),
                            new SimpleMeterRegistry()
                    ), mock(MetaLibraryLaunchBridge.class), passingJournal(), directTransactions(), mock(MetaFullLaunchStatusService.class), mock(MetaPagePromotionService.class)
            );
        }

        @Override
        Campaign createCampaign(MetaAccountEntity account, MetaFullLaunchRequestEntity launchRequest) {
            events.add("createCampaign");
            Campaign campaign = mock(Campaign.class);
            when(campaign.getId()).thenReturn("campaign-1");
            return campaign;
        }

        @Override
        Map<String, String> createAdSets(
                MetaAccountEntity account,
                String campaignId,
                CampaignPreset preset,
                List<MetaFullLaunchAdSetRequest> requests
        ) {
            return createAdSets(account, campaignId, preset, requests, null);
        }

        @Override
        Map<String, String> createAdSets(
                MetaAccountEntity account,
                String campaignId,
                CampaignPreset preset,
                List<MetaFullLaunchAdSetRequest> requests,
                String productSetId
        ) {
            events.add("createAdSets");
            return Map.of(requests.getFirst().name().trim(), "adset-1");
        }

        @Override
        Map<String, List<MetaAssetEntity>> loadAssets(
                MetaAccountEntity account,
                String ownerUserId,
                List<MetaFullLaunchCreativeRequest> requests
        ) {
            events.add("loadAssets");
            return Map.of();
        }

        @Override
        Map<String, String> createCreatives(
                MetaAccountEntity account,
                String ownerUserId,
                List<MetaFullLaunchCreativeRequest> requests,
                Map<String, List<MetaAssetEntity>> assets,
                MetaFullLaunchRequest launchRequest
        ) {
            events.add("createCreatives");
            return Map.of(requests.getFirst().name().trim(), "creative-1");
        }

        @Override
        List<String> createAds(
                MetaAccountEntity account,
                List<MetaFullLaunchAdRequest> requests,
                Map<String, String> adSetIds,
                Map<String, String> creativeIds
        ) {
            events.add("createAds");
            if (failOnCreateAds) {
                throw new IllegalStateException("Meta ad create failed");
            }
            return List.of("ad-1");
        }

        @Override
        void publishCreatedObjects(
                MetaAccountEntity account,
                MetaFullLaunchRequestEntity launch,
                String campaignId,
                Collection<String> adSetIds,
                List<String> adIds
        ) throws APIException {
            events.add("publish");
            publishedCampaignId = campaignId;
            publishedAdSetIds = List.copyOf(adSetIds);
            publishedAdIds = List.copyOf(adIds);
        }

        @Override
        void readBackCreatedObjects(MetaAccountEntity account, String ownerUserId, String campaignId) {
            events.add("readback");
        }

        @Override
        void compensateCreatedObjects(
                MetaAccountEntity account,
                MetaFullLaunchRequestEntity launchRequest,
                String campaignId,
                Collection<String> adSetIds,
                List<String> adIds
        ) {
            events.add("compensate");
            compensatedCampaignId = campaignId;
            compensatedAdSetIds = List.copyOf(adSetIds);
            compensatedAdIds = List.copyOf(adIds);
            launchRequest.markCompensationCompleted("test compensation");
        }
    }
}
