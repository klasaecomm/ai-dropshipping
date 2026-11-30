package dev.aidropshipping.metaadsexchange.meta.application;

import org.junit.jupiter.api.Test;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAdCreativeCacheEntity;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAdCreativeCacheRepository;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAdEntity;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAdRepository;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAdSetEntity;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAdSetRepository;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAccountEntity;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaCampaignEntity;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaCampaignRepository;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaCreativeRepository;

import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

class MetaCampaignReadModelServiceTests {

    private final MetaAccountService accountService = mock(MetaAccountService.class);
    private final MetaCampaignRepository campaignRepository = mock(MetaCampaignRepository.class);
    private final MetaAdSetRepository adSetRepository = mock(MetaAdSetRepository.class);
    private final MetaAdRepository adRepository = mock(MetaAdRepository.class);
    private final MetaAdCreativeCacheRepository creativeCacheRepository = mock(MetaAdCreativeCacheRepository.class);
    private final MetaCreativeRepository creativeRepository = mock(MetaCreativeRepository.class);
    private final MetaCampaignReadModelService service = new MetaCampaignReadModelService(
            accountService,
            mock(MetaCampaignBusinessBindingService.class),
            campaignRepository,
            adSetRepository,
            adRepository,
            creativeCacheRepository,
            creativeRepository
    );

    @Test
    void hierarchyGroupsAdsUnderAdSetsAndKeepsOrphansSeparateWithoutRemoteCalls() {
        UUID accountId = UUID.randomUUID();
        MetaAccountEntity account = MetaAccountEntity.create(MetaAccountEntity.MetaAccountCreation.builder()
                .ownerUserId("user-1")
                .name("Sandbox")
                .metaAccountId("act_1")
                .encryptedAccessToken("encrypted")
                .build());
        Instant now = Instant.parse("2026-06-25T10:00:00Z");
        MetaCampaignEntity campaign = MetaCampaignEntity.create("act_1", new MetaCampaignSummary(
                "campaign-1",
                "Campaign 1",
                "OUTCOME_TRAFFIC",
                "PAUSED",
                "PAUSED",
                "2026-06-25T09:00:00+0000"
        ), now);
        MetaAdSetEntity adSet = MetaAdSetEntity.create("act_1", new MetaAdSetSummary(
                "adset-1",
                "campaign-1",
                "PL",
                "PAUSED",
                "PAUSED",
                "800",
                null,
                null,
                null
        ), now);
        MetaAdEntity assignedAd = MetaAdEntity.create("act_1", new MetaAdSummary(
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
        ), now);
        MetaAdEntity orphanAd = MetaAdEntity.create("act_1", new MetaAdSummary(
                "ad-2",
                "campaign-1",
                "missing-adset",
                "Orphan",
                "PAUSED",
                "PAUSED",
                "creative-1",
                "https://example.com/thumb.jpg",
                "https://example.com/image.jpg",
                null,
                null,
                "https://example.com",
                null,
                null
        ), now);
        MetaAdCreativeCacheEntity creative = MetaAdCreativeCacheEntity.createFromAd("act_1", new MetaAdSummary(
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
        ), now);

        when(accountService.get(accountId, "user-1")).thenReturn(account);
        when(campaignRepository.findByAdAccountIdAndMetaCampaignId("act_1", "campaign-1"))
                .thenReturn(Optional.of(campaign));
        when(adSetRepository.findAllByAdAccountIdAndMetaCampaignIdOrderByNameAsc("act_1", "campaign-1"))
                .thenReturn(List.of(adSet));
        when(adRepository.findAllByAdAccountIdAndMetaCampaignIdOrderByNameAsc("act_1", "campaign-1"))
                .thenReturn(List.of(assignedAd, orphanAd));
        when(creativeCacheRepository.findAllByAdAccountIdAndMetaCreativeIdIn("act_1", List.of("creative-1")))
                .thenReturn(List.of(creative));
        when(creativeRepository.findAllByMetaCreativeIdIn(List.of("creative-1"))).thenReturn(List.of());

        MetaCampaignHierarchySummary hierarchy = service.getCampaignHierarchy(accountId, "user-1", "campaign-1");

        assertThat(hierarchy.adSetCount()).isEqualTo(1);
        assertThat(hierarchy.adCount()).isEqualTo(2);
        assertThat(hierarchy.creativeCount()).isEqualTo(1);
        assertThat(hierarchy.adSets()).hasSize(1);
        assertThat(hierarchy.adSets().getFirst().ads())
                .extracting(ad -> ad.ad().id())
                .containsExactly("ad-1");
        assertThat(hierarchy.unassignedAds())
                .extracting(ad -> ad.ad().id())
                .containsExactly("ad-2");
        assertThat(hierarchy.adSets().getFirst().ads().getFirst().creative().imageUrl())
                .isEqualTo("https://example.com/image.jpg");
    }
}
