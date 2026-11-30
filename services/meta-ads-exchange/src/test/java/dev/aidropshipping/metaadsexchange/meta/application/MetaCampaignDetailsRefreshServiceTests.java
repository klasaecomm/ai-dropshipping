package dev.aidropshipping.metaadsexchange.meta.application;

import org.junit.jupiter.api.Test;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAccountEntity;

import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class MetaCampaignDetailsRefreshServiceTests {

    private final MetaAccountService accountService = mock(MetaAccountService.class);
    private final MetaAccountCampaignManagementService managementService =
            mock(MetaAccountCampaignManagementService.class);
    private final MetaCampaignCacheService cacheService = mock(MetaCampaignCacheService.class);
    private final MetaCampaignDetailsRefreshService service = new MetaCampaignDetailsRefreshService(
            accountService,
            managementService,
            cacheService
    );

    @Test
    void refreshReadsSelectedCampaignDetailsFromMetaAndStoresThemInCache() throws Exception {
        MetaAccountEntity account = MetaAccountEntity.create(MetaAccountEntity.MetaAccountCreation.builder()
                .ownerUserId("user-1")
                .name("Sandbox")
                .metaAccountId("act_123")
                .encryptedAccessToken("encrypted")
                .build());
        MetaManagedCampaignSummary campaign = new MetaManagedCampaignSummary(
                "campaign-1",
                "Campaign 1",
                "OUTCOME_TRAFFIC",
                "PAUSED",
                "PAUSED",
                "500",
                null,
                null,
                "2026-06-25T10:00:00+0000",
                "2026-06-25T10:05:00+0000"
        );
        List<MetaAdSetSummary> adSets = List.of(new MetaAdSetSummary(
                "adset-1",
                "campaign-1",
                "Ad set 1",
                "PAUSED",
                "PAUSED",
                "500",
                null,
                null,
                null
        ));
        List<MetaAdSummary> ads = List.of(new MetaAdSummary(
                "ad-1",
                "campaign-1",
                "adset-1",
                "Ad 1",
                "PAUSED",
                "PAUSED",
                "creative-1",
                "https://example.com/thumb.jpg",
                "https://example.com/image.jpg",
                null,
                null,
                "https://example.com",
                null,
                "https://fb.me/preview"
        ));

        when(accountService.getForRemoteCall(account.getId(), "user-1")).thenReturn(account);
        when(managementService.getCampaign(account.getId(), "user-1", "campaign-1")).thenReturn(campaign);
        when(managementService.listCampaignAdSets(account.getId(), "user-1", "campaign-1")).thenReturn(adSets);
        when(managementService.listCampaignAds(account.getId(), "user-1", "campaign-1")).thenReturn(ads);

        MetaCampaignDetailsRefreshResult result = service.refresh(account.getId(), "user-1", " campaign-1 ");

        assertThat(result.campaign()).isEqualTo(campaign);
        assertThat(result.adSets()).isEqualTo(adSets);
        assertThat(result.ads()).isEqualTo(ads);
        verify(cacheService).upsertSnapshot(
                "act_123",
                List.of(new MetaCampaignSummary(
                        "campaign-1",
                        "Campaign 1",
                        "OUTCOME_TRAFFIC",
                        "PAUSED",
                        "PAUSED",
                        "2026-06-25T10:00:00+0000"
                )),
                adSets,
                ads,
                List.of()
        );
    }
}
