package dev.aidropshipping.metaadsexchange.meta.application;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAdEntity;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAdRepository;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAdSetEntity;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAdSetRepository;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaCampaignEntity;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaCampaignRepository;

import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.Optional;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class MetaWebhookDomainChangeProcessorTests {

    private final MetaCampaignRepository campaignRepository = mock(MetaCampaignRepository.class);
    private final MetaAdSetRepository adSetRepository = mock(MetaAdSetRepository.class);
    private final MetaAdRepository adRepository = mock(MetaAdRepository.class);
    private final Clock clock = Clock.fixed(Instant.parse("2026-06-21T12:00:00Z"), ZoneOffset.UTC);
    private final MetaWebhookDomainChangeProcessor processor = new MetaWebhookDomainChangeProcessor(
            campaignRepository,
            adSetRepository,
            adRepository,
            new ObjectMapper(),
            clock
    );

    @Test
    void appliesCampaignWebhookChangeToExistingReadModel() {
        MetaCampaignEntity campaign = MetaCampaignEntity.create(
                "act_123",
                new MetaCampaignSummary("campaign-1", "Old", "OUTCOME_SALES", "ACTIVE", "ACTIVE", "2026-06-20"),
                Instant.parse("2026-06-20T12:00:00Z")
        );
        when(campaignRepository.findByAdAccountIdAndMetaCampaignId("123", "campaign-1"))
                .thenReturn(Optional.empty());
        when(campaignRepository.findByAdAccountIdAndMetaCampaignId("act_123", "campaign-1"))
                .thenReturn(Optional.of(campaign));

        boolean applied = processor.apply("123", "campaigns", """
                {
                  "campaign_id": "campaign-1",
                  "name": "New campaign name",
                  "status": "PAUSED",
                  "effective_status": "PAUSED"
                }
                """);

        assertThat(applied).isTrue();
        assertThat(campaign.getName()).isEqualTo("New campaign name");
        assertThat(campaign.getStatus()).isEqualTo("PAUSED");
        assertThat(campaign.getEffectiveStatus()).isEqualTo("PAUSED");
        assertThat(campaign.getLastSyncedAt()).isEqualTo(clock.instant());
        verify(campaignRepository).save(campaign);
    }

    @Test
    void appliesAdSetBudgetWebhookChangeToExistingReadModel() {
        MetaAdSetEntity adSet = MetaAdSetEntity.create(
                "act_123",
                new MetaAdSetSummary("adset-1", "campaign-1", "Old", "ACTIVE", "ACTIVE", "1000", null, null, null),
                Instant.parse("2026-06-20T12:00:00Z")
        );
        when(adSetRepository.findByAdAccountIdAndMetaAdSetId("123", "adset-1"))
                .thenReturn(Optional.empty());
        when(adSetRepository.findByAdAccountIdAndMetaAdSetId("act_123", "adset-1"))
                .thenReturn(Optional.of(adSet));

        boolean applied = processor.apply("123", "adsets", """
                {
                  "adset_id": "adset-1",
                  "status": "PAUSED",
                  "daily_budget": "2500"
                }
                """);

        assertThat(applied).isTrue();
        assertThat(adSet.getStatus()).isEqualTo("PAUSED");
        assertThat(adSet.getDailyBudget()).isEqualTo(2500L);
        assertThat(adSet.getLastSyncedAt()).isEqualTo(clock.instant());
        verify(adSetRepository).save(adSet);
    }

    @Test
    void appliesAdCreativeWebhookChangeToExistingReadModel() {
        MetaAdEntity ad = MetaAdEntity.create(
                "act_123",
                new MetaAdSummary(
                        "ad-1",
                        "campaign-1",
                        "adset-1",
                        "Old",
                        "ACTIVE",
                        "ACTIVE",
                        "creative-old",
                        null,
                        null,
                        null,
                        null,
                        null,
                        null,
                        null
                ),
                Instant.parse("2026-06-20T12:00:00Z")
        );
        when(adRepository.findByAdAccountIdAndMetaAdId("123", "ad-1"))
                .thenReturn(Optional.empty());
        when(adRepository.findByAdAccountIdAndMetaAdId("act_123", "ad-1"))
                .thenReturn(Optional.of(ad));

        boolean applied = processor.apply("123", "ads", """
                {
                  "ad_id": "ad-1",
                  "name": "New ad",
                  "creative_id": "creative-new"
                }
                """);

        assertThat(applied).isTrue();
        assertThat(ad.getName()).isEqualTo("New ad");
        assertThat(ad.getCreativeId()).isEqualTo("creative-new");
        assertThat(ad.getLastSyncedAt()).isEqualTo(clock.instant());
        verify(adRepository).save(ad);
    }
}
