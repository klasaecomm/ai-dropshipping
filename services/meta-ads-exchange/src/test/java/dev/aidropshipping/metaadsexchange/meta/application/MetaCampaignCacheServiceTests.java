package dev.aidropshipping.metaadsexchange.meta.application;

import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import dev.aidropshipping.metaadsexchange.automation.domain.CampaignPreset;
import dev.aidropshipping.metaadsexchange.meta.domain.MetaCampaignType;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAdEntity;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAdCreativeCacheRepository;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAdRepository;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAdSetEntity;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAdSetRepository;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaCampaignEntity;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaCampaignLaunchRequestEntity;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaCampaignLaunchRequestRepository;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaCampaignMetricEntity;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaCampaignMetricRepository;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaCampaignRepository;

import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.Optional;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class MetaCampaignCacheServiceTests {

    private final MetaCampaignRepository campaignRepository = mock(MetaCampaignRepository.class);
    private final MetaAdSetRepository adSetRepository = mock(MetaAdSetRepository.class);
    private final MetaAdRepository adRepository = mock(MetaAdRepository.class);
    private final MetaAdCreativeCacheRepository creativeCacheRepository = mock(MetaAdCreativeCacheRepository.class);
    private final MetaCampaignMetricRepository campaignMetricRepository = mock(MetaCampaignMetricRepository.class);
    private final MetaCampaignLaunchRequestRepository launchRequestRepository = mock(MetaCampaignLaunchRequestRepository.class);
    private final MetaCampaignCacheService service = new MetaCampaignCacheService(
            campaignRepository,
            adSetRepository,
            adRepository,
            creativeCacheRepository,
            campaignMetricRepository,
            launchRequestRepository
    );

    @Test
    void upsertCampaignsCreatesNewSnapshotWithLaunchMetadata() {
        MetaCampaignSummary summary = new MetaCampaignSummary(
                "campaign-1",
                "Sandbox campaign",
                "OUTCOME_SALES",
                "PAUSED",
                "PAUSED",
                "2026-06-15"
        );
        MetaCampaignLaunchRequestEntity launchRequest = MetaCampaignLaunchRequestEntity.create(
                MetaCampaignLaunchRequestEntity.MetaCampaignLaunchCreation.builder()
                        .campaignName("Sandbox campaign")
                        .ownerUserId("user-1")
                        .brandId("brand-1")
                        .productId("product-1")
                        .campaignType(MetaCampaignType.TEST)
                        .preset(CampaignPreset.SALES)
                        .build()
        );
        launchRequest.markCompleted("campaign-1");

        when(campaignRepository.findByAdAccountIdAndMetaCampaignId("act_1", "campaign-1"))
                .thenReturn(Optional.empty());
        when(launchRequestRepository.findFirstByMetaCampaignId("campaign-1"))
                .thenReturn(Optional.of(launchRequest));

        service.upsertSnapshot("act_1", List.of(summary), List.of(), List.of(), List.of());

        ArgumentCaptor<MetaCampaignEntity> captor = ArgumentCaptor.forClass(MetaCampaignEntity.class);
        verify(campaignRepository).save(captor.capture());
        MetaCampaignEntity saved = captor.getValue();
        assertThat(saved.getAdAccountId()).isEqualTo("act_1");
        assertThat(saved.getMetaCampaignId()).isEqualTo("campaign-1");
        assertThat(saved.getName()).isEqualTo("Sandbox campaign");
        assertThat(saved.getObjective()).isEqualTo("OUTCOME_SALES");
        assertThat(saved.getStatus()).isEqualTo("PAUSED");
        assertThat(saved.getEffectiveStatus()).isEqualTo("PAUSED");
        assertThat(saved.getCreatedTime()).isEqualTo("2026-06-15");
        assertThat(saved.getOwnerUserId()).isEqualTo("user-1");
        assertThat(saved.getBrandId()).isEqualTo("brand-1");
        assertThat(saved.getProductId()).isEqualTo("product-1");
        assertThat(saved.getCampaignType()).isEqualTo(MetaCampaignType.TEST);
        assertThat(saved.getFirstSeenAt()).isNotNull();
        assertThat(saved.getLastSyncedAt()).isNotNull();
    }

    @Test
    void upsertCampaignsUpdatesExistingSnapshotInsteadOfCreatingDuplicateState() {
        MetaCampaignSummary existingSummary = new MetaCampaignSummary(
                "campaign-1",
                "Old campaign",
                "OUTCOME_TRAFFIC",
                "ACTIVE",
                "ACTIVE",
                "2026-06-15"
        );
        MetaCampaignEntity existing = MetaCampaignEntity.create("act_1", existingSummary, Instant.parse("2026-06-15T00:00:00Z"));
        MetaCampaignSummary refreshedSummary = new MetaCampaignSummary(
                "campaign-1",
                "Updated campaign",
                "OUTCOME_TRAFFIC",
                "PAUSED",
                "PAUSED",
                "2026-06-15"
        );

        when(campaignRepository.findByAdAccountIdAndMetaCampaignId("act_1", "campaign-1"))
                .thenReturn(Optional.of(existing));
        when(launchRequestRepository.findFirstByMetaCampaignId("campaign-1"))
                .thenReturn(Optional.empty());

        service.upsertSnapshot("act_1", List.of(refreshedSummary), List.of(), List.of(), List.of());

        verify(campaignRepository).save(existing);
        assertThat(existing.getName()).isEqualTo("Updated campaign");
        assertThat(existing.getStatus()).isEqualTo("PAUSED");
        assertThat(existing.getEffectiveStatus()).isEqualTo("PAUSED");
        assertThat(existing.getFirstSeenAt()).isEqualTo(Instant.parse("2026-06-15T00:00:00Z"));
    }

    @Test
    void upsertSnapshotStoresAdSetsAdsAndCampaignMetricsSeparately() {
        MetaAdSetSummary adSet = new MetaAdSetSummary(
                "adset-1",
                "campaign-1",
                "Ad set",
                "ACTIVE",
                "ACTIVE",
                "5000",
                null,
                "2026-06-15",
                null
        );
        MetaAdSummary ad = new MetaAdSummary(
                "ad-1",
                "campaign-1",
                "adset-1",
                "Ad",
                "ACTIVE",
                "ACTIVE",
                "creative-1",
                null,
                null,
                null,
                null,
                null,
                null,
                null
        );
        MetaInsightsSummary insight = new MetaInsightsSummary(
                "2026-06-01",
                "2026-06-15",
                "campaign-1",
                "Campaign",
                "123.45",
                "1000",
                "900",
                "1.111111",
                "50",
                "2.469",
                "123.45",
                "5.0",
                "4",
                "250.00",
                "2.024",
                "2.030",
                "40", "22", "8", "30", "20", "10", null, null
        );

        when(adSetRepository.findByAdAccountIdAndMetaAdSetId("act_1", "adset-1"))
                .thenReturn(Optional.empty());
        when(adRepository.findByAdAccountIdAndMetaAdId("act_1", "ad-1"))
                .thenReturn(Optional.empty());
        when(campaignMetricRepository.findByAdAccountIdAndMetaCampaignIdAndDateStartAndDateStop(
                "act_1",
                "campaign-1",
                LocalDate.parse("2026-06-01"),
                LocalDate.parse("2026-06-15")
        ))
                .thenReturn(Optional.empty());

        MetaCampaignSyncResult result = service.upsertSnapshot(
                "act_1",
                List.of(),
                List.of(adSet),
                List.of(ad),
                List.of(insight)
        );

        ArgumentCaptor<MetaAdSetEntity> adSetCaptor = ArgumentCaptor.forClass(MetaAdSetEntity.class);
        ArgumentCaptor<MetaAdEntity> adCaptor = ArgumentCaptor.forClass(MetaAdEntity.class);
        ArgumentCaptor<MetaCampaignMetricEntity> metricCaptor = ArgumentCaptor.forClass(MetaCampaignMetricEntity.class);
        verify(adSetRepository).save(adSetCaptor.capture());
        verify(adRepository).save(adCaptor.capture());
        verify(campaignMetricRepository).save(metricCaptor.capture());

        assertThat(result.refreshedAdSets()).isEqualTo(1);
        assertThat(result.refreshedAds()).isEqualTo(1);
        assertThat(result.refreshedInsightRows()).isEqualTo(1);

        MetaAdSetEntity savedAdSet = adSetCaptor.getValue();
        assertThat(savedAdSet.getMetaCampaignId()).isEqualTo("campaign-1");
        assertThat(savedAdSet.getDailyBudget()).isEqualTo(5000L);

        MetaAdEntity savedAd = adCaptor.getValue();
        assertThat(savedAd.getMetaCampaignId()).isEqualTo("campaign-1");
        assertThat(savedAd.getMetaAdSetId()).isEqualTo("adset-1");
        assertThat(savedAd.getCreativeId()).isEqualTo("creative-1");

        MetaCampaignMetricEntity savedMetric = metricCaptor.getValue();
        assertThat(savedMetric.getMetaCampaignId()).isEqualTo("campaign-1");
        assertThat(savedMetric.getSpend()).isEqualByComparingTo(new BigDecimal("123.45"));
        assertThat(savedMetric.getImpressions()).isEqualTo(1000L);
        assertThat(savedMetric.getReach()).isEqualTo(900L);
        assertThat(savedMetric.getFrequency()).isEqualByComparingTo(new BigDecimal("1.111111"));
        assertThat(savedMetric.getClicks()).isEqualTo(50L);
        assertThat(savedMetric.getPurchases()).isEqualByComparingTo(new BigDecimal("4"));
        assertThat(savedMetric.getPurchaseValue()).isEqualByComparingTo(new BigDecimal("250.00"));
        assertThat(savedMetric.getPurchaseRoas()).isEqualByComparingTo(new BigDecimal("2.024"));
        assertThat(savedMetric.getWebsitePurchaseRoas()).isEqualByComparingTo(new BigDecimal("2.030"));
    }
}
