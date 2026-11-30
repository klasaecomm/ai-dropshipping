package dev.aidropshipping.metaadsexchange.meta.application;

import com.facebook.ads.sdk.APIException;
import org.junit.jupiter.api.Test;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAccountEntity;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAccountRepository;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAccountStatus;

import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class MetaCampaignSyncServiceTests {

    private final MetaAccountRepository accountRepository = mock(MetaAccountRepository.class);
    private final MetaAccountCampaignManagementService campaignManagementService =
            mock(MetaAccountCampaignManagementService.class);
    private final MetaCampaignCacheService campaignCacheService = mock(MetaCampaignCacheService.class);
    private final MetaCampaignSyncService service = new MetaCampaignSyncService(
            accountRepository,
            campaignManagementService,
            campaignCacheService
    );

    @Test
    void refreshCampaignsUsesAccountLevelAdSetAndAdReadsToAvoidPerCampaignApiFanOut() throws Exception {
        MetaAccountEntity account = MetaAccountEntity.create(MetaAccountEntity.MetaAccountCreation.builder()
                .ownerUserId("user-1")
                .name("Sandbox")
                .metaAccountId("act_123")
                .encryptedAccessToken("encrypted")
                .build());
        List<MetaManagedCampaignSummary> campaigns = List.of(
                new MetaManagedCampaignSummary("campaign-1", "Campaign 1", "OUTCOME_TRAFFIC", "PAUSED", "PAUSED", null, null, null, null, null),
                new MetaManagedCampaignSummary("campaign-2", "Campaign 2", "OUTCOME_TRAFFIC", "PAUSED", "PAUSED", null, null, null, null, null)
        );
        List<MetaAdSetSummary> adSets = List.of(new MetaAdSetSummary(
                "adset-1",
                "campaign-1",
                "Ad set",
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
                "Ad",
                "PAUSED",
                "PAUSED",
                null,
                null,
                null,
                null,
                null,
                null,
                null,
                null
        ));

        when(accountRepository.findAllByStatus(MetaAccountStatus.ACTIVE)).thenReturn(List.of(account));
        when(campaignManagementService.listCampaigns(account.getId(), "user-1")).thenReturn(campaigns);
        when(campaignManagementService.listAdSets(account.getId(), "user-1")).thenReturn(adSets);
        when(campaignManagementService.listAds(account.getId(), "user-1")).thenReturn(ads);
        when(campaignManagementService.listCampaignInsights(account.getId(), "user-1", "last_30d")).thenReturn(List.of());
        when(campaignCacheService.upsertCampaigns("act_123", List.of(
                new MetaCampaignSummary("campaign-1", "Campaign 1", "OUTCOME_TRAFFIC", "PAUSED", "PAUSED", null),
                new MetaCampaignSummary("campaign-2", "Campaign 2", "OUTCOME_TRAFFIC", "PAUSED", "PAUSED", null)
        ))).thenReturn(2);
        when(campaignCacheService.upsertAdSets("act_123", adSets)).thenReturn(1);
        when(campaignCacheService.upsertAds("act_123", ads)).thenReturn(1);

        MetaCampaignSyncResult result = service.refreshCampaigns();

        assertThat(result.refreshedCampaigns()).isEqualTo(2);
        assertThat(result.refreshedAdSets()).isEqualTo(1);
        assertThat(result.refreshedAds()).isEqualTo(1);
        assertThat(result.failedSections()).isEmpty();
        verify(campaignManagementService).listAdSets(account.getId(), "user-1");
        verify(campaignManagementService).listAds(account.getId(), "user-1");
        verify(campaignManagementService, never()).listCampaignAdSets(account.getId(), "user-1", "campaign-1");
        verify(campaignManagementService, never()).listCampaignAdSets(account.getId(), "user-1", "campaign-2");
        verify(campaignManagementService, never()).listCampaignAds(account.getId(), "user-1", "campaign-1");
        verify(campaignManagementService, never()).listCampaignAds(account.getId(), "user-1", "campaign-2");
    }

    @Test
    void refreshCampaignsKeepsCampaignCacheWhenAdSetReadIsRateLimited() throws Exception {
        MetaAccountEntity account = MetaAccountEntity.create(MetaAccountEntity.MetaAccountCreation.builder()
                .ownerUserId("user-1")
                .name("Sandbox")
                .metaAccountId("act_123")
                .encryptedAccessToken("encrypted")
                .build());
        when(accountRepository.findAllByStatus(MetaAccountStatus.ACTIVE)).thenReturn(List.of(account));
        when(campaignManagementService.listCampaigns(account.getId(), "user-1")).thenReturn(List.of(
                new MetaManagedCampaignSummary("campaign-1", "Campaign 1", "OUTCOME_TRAFFIC", "PAUSED", "PAUSED", null, null, null, null, null)
        ));
        when(campaignCacheService.upsertCampaigns("act_123", List.of(
                new MetaCampaignSummary("campaign-1", "Campaign 1", "OUTCOME_TRAFFIC", "PAUSED", "PAUSED", null)
        ))).thenReturn(1);
        when(campaignManagementService.listAdSets(account.getId(), "user-1"))
                .thenThrow(new APIException("rate limited"));
        when(campaignManagementService.listAds(account.getId(), "user-1")).thenReturn(List.of());
        when(campaignManagementService.listCampaignInsights(account.getId(), "user-1", "last_30d")).thenReturn(List.of());

        MetaCampaignSyncResult result = service.refreshCampaigns();

        assertThat(result.refreshedCampaigns()).isEqualTo(1);
        assertThat(result.refreshedAdSets()).isZero();
        assertThat(result.failedSections()).containsExactly(account.getId() + ":adSets");
    }
}
