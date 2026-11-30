package dev.aidropshipping.metaadsexchange.meta.application;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import dev.aidropshipping.metaadsexchange.automation.domain.CampaignPreset;
import dev.aidropshipping.metaadsexchange.meta.domain.MetaCreativeFormat;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAccountEntity;
import dev.aidropshipping.metaadsexchange.web.dto.MetaAdAppendRequest;
import dev.aidropshipping.metaadsexchange.web.dto.MetaAdSetCreateRequest;
import dev.aidropshipping.metaadsexchange.web.dto.MetaAdSetManagementUpdateRequest;
import dev.aidropshipping.metaadsexchange.web.dto.MetaFullLaunchAdSetRequest;

import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyList;
import static org.mockito.ArgumentMatchers.argThat;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

class MetaAdSetAppendServiceTests {

    private final MetaAccountService accountService = mock(MetaAccountService.class);
    private final MetaAccountCampaignManagementService managementService = mock(MetaAccountCampaignManagementService.class);
    private final MetaFullLaunchService fullLaunchService = mock(MetaFullLaunchService.class);
    private final MetaAdAppendService adAppendService = mock(MetaAdAppendService.class);
    private final MetaCampaignCacheService cacheService = mock(MetaCampaignCacheService.class);
    private final MetaPagePromotionService pagePromotion = mock(MetaPagePromotionService.class);
    private final MetaAdSetAppendService service = new MetaAdSetAppendService(
            accountService, managementService, fullLaunchService, adAppendService, cacheService, new ObjectMapper(), pagePromotion);

    private final UUID accountId = UUID.randomUUID();
    private final UUID productId = UUID.randomUUID();

    @Test
    void createsAdSetFromCampaignObjectiveAndAppendsAdsOneByOne() throws Exception {
        var account = accountWithPixel();
        when(accountService.getForRemoteCall(accountId, "user-1")).thenReturn(account);
        when(managementService.getCampaign(accountId, "user-1", "camp-1"))
                .thenReturn(new MetaManagedCampaignSummary("camp-1", "Produkt", "OUTCOME_SALES", "ACTIVE", "ACTIVE",
                        null, null, null, null, null));
        when(fullLaunchService.createAdSets(eq(account), eq("camp-1"), eq(CampaignPreset.SALES), anyList()))
                .thenReturn(Map.of("Produkt - DE", "set-1"));
        var summary = new MetaAdSetSummary("set-1", "camp-1", "Produkt - DE", "PAUSED", "PAUSED", "3000", null, null, null);
        when(managementService.getAdSet(accountId, "user-1", "set-1")).thenReturn(summary);
        var okAd = new MetaAdSummary("ad-1", "camp-1", "set-1", "Reklama 1", "PAUSED", "PAUSED", null, null, null, null, null, null, null, null);
        when(adAppendService.append(eq(accountId), eq("user-1"), eq("set-1"), argThat(r -> r != null && "Reklama 1".equals(r.name()))))
                .thenReturn(okAd);
        when(adAppendService.append(eq(accountId), eq("user-1"), eq("set-1"), argThat(r -> r != null && "Reklama 2".equals(r.name()))))
                .thenThrow(new IllegalArgumentException("Wybrana kreacja nie jest wideo."));

        var result = service.create(accountId, "user-1", "camp-1", new MetaAdSetCreateRequest(
                "Produkt - DE", List.of("de", "DE", "at"), 3000L, null, null, null, null,
                List.of(ad("Reklama 1"), ad("Reklama 2"))));

        verify(fullLaunchService).createAdSets(eq(account), eq("camp-1"), eq(CampaignPreset.SALES), argThat((List<MetaFullLaunchAdSetRequest> requests) ->
                requests.size() == 1
                        && requests.getFirst().name().equals("Produkt - DE")
                        && requests.getFirst().dailyBudget() == 3000L
                        && requests.getFirst().targetingJson().equals("{\"geo_locations\":{\"countries\":[\"DE\",\"AT\"]}}")));
        verify(cacheService).upsertAdSets("act_123", List.of(summary));
        // Reklama bez własnego statusu dziedziczy status zestawu (PAUSED).
        verify(adAppendService).append(eq(accountId), eq("user-1"), eq("set-1"),
                argThat(r -> "Reklama 1".equals(r.name()) && "PAUSED".equals(r.status())));
        verify(managementService, never()).updateAdSet(any(), any(), any(), any());
        assertThat(result.adSet()).isEqualTo(summary);
        assertThat(result.ads()).containsExactly(okAd);
        assertThat(result.failures()).singleElement().satisfies(failure -> {
            assertThat(failure.name()).isEqualTo("Reklama 2");
            assertThat(failure.message()).contains("nie jest wideo");
        });
    }

    @Test
    void activatesAdSetAfterAdsWhenRequested() throws Exception {
        var account = accountWithPixel();
        when(accountService.getForRemoteCall(accountId, "user-1")).thenReturn(account);
        when(managementService.getCampaign(accountId, "user-1", "camp-1"))
                .thenReturn(new MetaManagedCampaignSummary("camp-1", "Produkt", "OUTCOME_TRAFFIC", "ACTIVE", "ACTIVE",
                        null, null, null, null, null));
        when(fullLaunchService.createAdSets(eq(account), eq("camp-1"), eq(CampaignPreset.TRAFFIC), anyList()))
                .thenReturn(Map.of("Produkt - PL", "set-2"));
        var paused = new MetaAdSetSummary("set-2", "camp-1", "Produkt - PL", "PAUSED", "PAUSED", "1000", null, null, null);
        var active = new MetaAdSetSummary("set-2", "camp-1", "Produkt - PL", "ACTIVE", "ACTIVE", "1000", null, null, null);
        when(managementService.getAdSet(accountId, "user-1", "set-2")).thenReturn(paused);
        when(managementService.updateAdSet(eq(accountId), eq("user-1"), eq("set-2"), any())).thenReturn(active);

        var result = service.create(accountId, "user-1", "camp-1", new MetaAdSetCreateRequest(
                "Produkt - PL", List.of("PL"), 1000L, "active", null, null, null, List.of()));

        verify(managementService).updateAdSet(eq(accountId), eq("user-1"), eq("set-2"),
                argThat((MetaAdSetManagementUpdateRequest r) -> "ACTIVE".equals(r.status()) && r.name() == null));
        assertThat(result.adSet().status()).isEqualTo("ACTIVE");
        assertThat(result.ads()).isEmpty();
        assertThat(result.failures()).isEmpty();
    }

    @Test
    void rejectsMissingCountriesBudgetAndSalesWithoutPixel() throws Exception {
        assertThatThrownBy(() -> service.create(accountId, "user-1", "camp-1",
                new MetaAdSetCreateRequest("X", List.of(), 1000L, null, null, null, null, List.of())))
                .isInstanceOf(IllegalArgumentException.class).hasMessageContaining("countries");
        assertThatThrownBy(() -> service.create(accountId, "user-1", "camp-1",
                new MetaAdSetCreateRequest("X", List.of("PL"), 0L, null, null, null, null, List.of())))
                .isInstanceOf(IllegalArgumentException.class).hasMessageContaining("dailyBudget");
        assertThatThrownBy(() -> service.create(accountId, "user-1", "camp-1",
                new MetaAdSetCreateRequest("X", List.of("Polska"), 1000L, null, null, null, null, List.of())))
                .isInstanceOf(IllegalArgumentException.class).hasMessageContaining("ISO 3166");

        when(accountService.getForRemoteCall(accountId, "user-1")).thenReturn(accountWithoutPixel());
        when(managementService.getCampaign(accountId, "user-1", "camp-1"))
                .thenReturn(new MetaManagedCampaignSummary("camp-1", "Produkt", "OUTCOME_SALES", "ACTIVE", "ACTIVE",
                        null, null, null, null, null));
        assertThatThrownBy(() -> service.create(accountId, "user-1", "camp-1",
                new MetaAdSetCreateRequest("X", List.of("PL"), 1000L, null, null, null, null, List.of())))
                .isInstanceOf(IllegalArgumentException.class).hasMessageContaining("pixelId");
        verify(fullLaunchService, never()).createAdSets(any(), any(), any(), anyList());
    }

    @Test
    void narrowsTargetingToTheChosenSavedAudiences() throws Exception {
        var account = accountWithPixel();
        when(accountService.getForRemoteCall(accountId, "user-1")).thenReturn(account);
        when(managementService.getCampaign(accountId, "user-1", "camp-1"))
                .thenReturn(new MetaManagedCampaignSummary("camp-1", "Produkt", "OUTCOME_TRAFFIC", "ACTIVE", "ACTIVE",
                        null, null, null, null, null));
        when(fullLaunchService.createAdSets(eq(account), eq("camp-1"), eq(CampaignPreset.TRAFFIC), anyList()))
                .thenReturn(Map.of("Produkt - PL - LAL", "set-3"));
        when(managementService.getAdSet(accountId, "user-1", "set-3")).thenReturn(
                new MetaAdSetSummary("set-3", "camp-1", "Produkt - PL - LAL", "PAUSED", "PAUSED", "1000", null, null, null));

        service.create(accountId, "user-1", "camp-1", new MetaAdSetCreateRequest(
                "Produkt - PL - LAL", List.of("PL"), 1000L, null, null, null, null, List.of(),
                // Ten sam identyfikator dwa razy to jeden odbiorca, nie dwa.
                List.of("1201", "1201", "1305")));

        verify(fullLaunchService).createAdSets(eq(account), eq("camp-1"), eq(CampaignPreset.TRAFFIC),
                argThat((List<MetaFullLaunchAdSetRequest> requests) -> requests.getFirst().targetingJson().equals(
                        "{\"geo_locations\":{\"countries\":[\"PL\"]},"
                                + "\"custom_audiences\":[{\"id\":\"1201\"},{\"id\":\"1305\"}]}")));
    }

    @Test
    void keepsTargetingBroadWhenNoAudienceIsChosen() throws Exception {
        // Brak grupy to swiadome „szeroko" — targetowanie ma wtedy zostac samym krajem.
        var account = accountWithPixel();
        when(accountService.getForRemoteCall(accountId, "user-1")).thenReturn(account);
        when(managementService.getCampaign(accountId, "user-1", "camp-1"))
                .thenReturn(new MetaManagedCampaignSummary("camp-1", "Produkt", "OUTCOME_TRAFFIC", "ACTIVE", "ACTIVE",
                        null, null, null, null, null));
        when(fullLaunchService.createAdSets(eq(account), eq("camp-1"), eq(CampaignPreset.TRAFFIC), anyList()))
                .thenReturn(Map.of("Produkt - PL", "set-4"));
        when(managementService.getAdSet(accountId, "user-1", "set-4")).thenReturn(
                new MetaAdSetSummary("set-4", "camp-1", "Produkt - PL", "PAUSED", "PAUSED", "1000", null, null, null));

        service.create(accountId, "user-1", "camp-1", new MetaAdSetCreateRequest(
                "Produkt - PL", List.of("PL"), 1000L, null, null, null, null, List.of(), List.of()));

        verify(fullLaunchService).createAdSets(eq(account), eq("camp-1"), eq(CampaignPreset.TRAFFIC),
                argThat((List<MetaFullLaunchAdSetRequest> requests) -> requests.getFirst().targetingJson()
                        .equals("{\"geo_locations\":{\"countries\":[\"PL\"]}}")));
    }

    @Test
    void rejectsBlankAudienceIdBeforeCreatingAnything() {
        assertThatThrownBy(() -> service.create(accountId, "user-1", "camp-1", new MetaAdSetCreateRequest(
                "X", List.of("PL"), 1000L, null, null, null, null, List.of(), List.of(" "))))
                .isInstanceOf(IllegalArgumentException.class).hasMessageContaining("audienceIds");
    }

    // Strona marki zestawu: „Nowy zestaw” z panelu też idzie ze Strony marki produktu.
    @Test
    void brandPageIsVerifiedBeforeTheAdSetAndGivenToEveryAd() throws Exception {
        var account = accountWithPixel();
        when(accountService.getForRemoteCall(accountId, "user-1")).thenReturn(account);
        when(managementService.getCampaign(accountId, "user-1", "camp-1"))
                .thenReturn(new MetaManagedCampaignSummary("camp-1", "Produkt", "OUTCOME_SALES", "ACTIVE", "ACTIVE",
                        null, null, null, null, null));
        when(fullLaunchService.createAdSets(eq(account), eq("camp-1"), eq(CampaignPreset.SALES), anyList()))
                .thenReturn(Map.of("Produkt - PL", "set-5"));
        when(managementService.getAdSet(accountId, "user-1", "set-5")).thenReturn(
                new MetaAdSetSummary("set-5", "camp-1", "Produkt - PL", "PAUSED", "PAUSED", "1000", null, null, null));
        when(adAppendService.append(eq(accountId), eq("user-1"), eq("set-5"), any())).thenReturn(
                new MetaAdSummary("ad-set-5", "camp-1", "set-5", "Reklama", "PAUSED", "PAUSED", null, null, null, null, null, null, null, null));

        service.create(accountId, "user-1", "camp-1", new MetaAdSetCreateRequest(
                "Produkt - PL", List.of("PL"), 1000L, null, null, null, null, List.of(ad("Reklama 1"), ad("Reklama 2")), null, " 1000000000000001 "));

        var order = org.mockito.Mockito.inOrder(pagePromotion, fullLaunchService);
        order.verify(pagePromotion).requireEligible(account, "1000000000000001");
        order.verify(fullLaunchService).createAdSets(eq(account), eq("camp-1"), eq(CampaignPreset.SALES), anyList());
        verify(adAppendService, org.mockito.Mockito.times(2)).append(eq(accountId), eq("user-1"), eq("set-5"),
                argThat(r -> r != null && "1000000000000001".equals(r.creative().pageId()) && "PAUSED".equals(r.status())));
    }

    @Test
    void brandPageMetaDoesNotExposeLeavesNoEmptyAdSet() throws Exception {
        var account = accountWithPixel();
        when(accountService.getForRemoteCall(accountId, "user-1")).thenReturn(account);
        when(managementService.getCampaign(accountId, "user-1", "camp-1"))
                .thenReturn(new MetaManagedCampaignSummary("camp-1", "Produkt", "OUTCOME_SALES", "ACTIVE", "ACTIVE",
                        null, null, null, null, null));
        org.mockito.Mockito.doThrow(new MetaPagePromotionService.Blocked(new MetaPagePromotionService.Result(
                MetaPagePromotionService.Status.ABSENT, "act_123", "1000000000000001", "PAGE_NOT_PROMOTABLE", "Page absent", java.time.Instant.now())))
                .when(pagePromotion).requireEligible(account, "1000000000000001");

        assertThatThrownBy(() -> service.create(accountId, "user-1", "camp-1", new MetaAdSetCreateRequest(
                "Produkt - PL", List.of("PL"), 1000L, "ACTIVE", null, null, null, List.of(ad("Reklama 1")), null, "1000000000000001")))
                .isInstanceOf(MetaPagePromotionService.Blocked.class).hasMessageContaining("PAGE_NOT_PROMOTABLE");
        verify(fullLaunchService, never()).createAdSets(any(), any(), any(), anyList());
        verify(adAppendService, never()).append(any(), any(), any(), any());
    }

    @Test
    void rejectsMalformedBrandPageOrAnAdFromAnotherPageBeforeAnyMetaCall() throws Exception {
        assertThatThrownBy(() -> service.create(accountId, "user-1", "camp-1", new MetaAdSetCreateRequest(
                "X", List.of("PL"), 1000L, null, null, null, null, List.of(), null, "nazwa-marki")))
                .isInstanceOf(IllegalArgumentException.class).hasMessageContaining("pageId musi być numerycznym");
        var foreign = new MetaAdAppendRequest("Obca", null, productId, ad("Obca").creative().withPageId("1000000000000004"));
        assertThatThrownBy(() -> service.create(accountId, "user-1", "camp-1", new MetaAdSetCreateRequest(
                "X", List.of("PL"), 1000L, null, null, null, null, List.of(foreign), null, "1000000000000001")))
                .isInstanceOf(IllegalArgumentException.class).hasMessageContaining("inną Stronę");
        verifyNoInteractions(accountService, pagePromotion, fullLaunchService, adAppendService);
    }

    @Test
    void withoutBrandPageAdsKeepAccountPageAndNoExtraProviderRead() throws Exception {
        var account = accountWithPixel();
        when(accountService.getForRemoteCall(accountId, "user-1")).thenReturn(account);
        when(managementService.getCampaign(accountId, "user-1", "camp-1"))
                .thenReturn(new MetaManagedCampaignSummary("camp-1", "Produkt", "OUTCOME_SALES", "ACTIVE", "ACTIVE",
                        null, null, null, null, null));
        when(fullLaunchService.createAdSets(eq(account), eq("camp-1"), eq(CampaignPreset.SALES), anyList()))
                .thenReturn(Map.of("Produkt - PL", "set-6"));
        when(managementService.getAdSet(accountId, "user-1", "set-6")).thenReturn(
                new MetaAdSetSummary("set-6", "camp-1", "Produkt - PL", "PAUSED", "PAUSED", "1000", null, null, null));
        when(adAppendService.append(eq(accountId), eq("user-1"), eq("set-6"), any())).thenReturn(
                new MetaAdSummary("ad-set-6", "camp-1", "set-6", "Reklama", "PAUSED", "PAUSED", null, null, null, null, null, null, null, null));
        service.create(accountId, "user-1", "camp-1", new MetaAdSetCreateRequest(
                "Produkt - PL", List.of("PL"), 1000L, null, null, null, null, List.of(ad("Reklama 1"))));
        verifyNoInteractions(pagePromotion);
        verify(adAppendService).append(eq(accountId), eq("user-1"), eq("set-6"), argThat(r -> r != null && r.creative().pageId() == null));
    }

    @Test
    void mapsMetaObjectivesToPresets() {
        assertThat(MetaAdSetAppendService.presetFor("OUTCOME_SALES")).isEqualTo(CampaignPreset.SALES);
        assertThat(MetaAdSetAppendService.presetFor("outcome_leads")).isEqualTo(CampaignPreset.LEADS);
        assertThat(MetaAdSetAppendService.presetFor("CONVERSIONS")).isEqualTo(CampaignPreset.SALES);
        assertThat(MetaAdSetAppendService.presetFor("LINK_CLICKS")).isEqualTo(CampaignPreset.TRAFFIC);
        assertThat(MetaAdSetAppendService.presetFor(null)).isEqualTo(CampaignPreset.TRAFFIC);
    }

    private MetaAdAppendRequest ad(String name) {
        return new MetaAdAppendRequest(name, null, productId, new MetaAdAppendRequest.MetaAdAppendCreativeRequest(
                null, "Nagłówek", "Tekst", null, "SHOP_NOW", "https://sklep.example/p", MetaCreativeFormat.SINGLE_VIDEO,
                UUID.randomUUID(), "https://panel.example/pliki/kreacje/x.mp4", null));
    }

    private static MetaAccountEntity accountWithoutPixel() {
        return MetaAccountEntity.create(MetaAccountEntity.MetaAccountCreation.builder()
                .ownerUserId("user-1").name("Sandbox").metaAccountId("act_123").encryptedAccessToken("t").build());
    }

    private static MetaAccountEntity accountWithPixel() {
        return MetaAccountEntity.create(MetaAccountEntity.MetaAccountCreation.builder()
                .ownerUserId("user-1").name("Sandbox").metaAccountId("act_123").pixelId("pixel-1").encryptedAccessToken("t").build());
    }
}
