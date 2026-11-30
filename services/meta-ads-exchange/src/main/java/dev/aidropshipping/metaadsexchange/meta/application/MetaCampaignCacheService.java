package dev.aidropshipping.metaadsexchange.meta.application;

import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAdEntity;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAdCreativeCacheEntity;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAdCreativeCacheRepository;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAdRepository;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAdSetEntity;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAdSetRepository;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaCampaignEntity;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaCampaignLaunchRequestRepository;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaCampaignMetricEntity;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaCampaignMetricRepository;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaCampaignRepository;

import java.time.Instant;
import java.time.LocalDate;
import java.time.format.DateTimeParseException;
import java.util.List;

@Service
@RequiredArgsConstructor
public class MetaCampaignCacheService {

    private final MetaCampaignRepository campaignRepository;
    private final MetaAdSetRepository adSetRepository;
    private final MetaAdRepository adRepository;
    private final MetaAdCreativeCacheRepository creativeCacheRepository;
    private final MetaCampaignMetricRepository campaignMetricRepository;
    private final MetaCampaignLaunchRequestRepository launchRequestRepository;

    @Transactional
    public int upsertCampaigns(String adAccountId, List<MetaCampaignSummary> campaigns) {
        return upsertCampaignsInternal(adAccountId, campaigns);
    }

    @Transactional
    public int upsertAdSets(String adAccountId, List<MetaAdSetSummary> adSets) {
        return upsertAdSetsInternal(adAccountId, adSets);
    }

    @Transactional
    public int upsertAds(String adAccountId, List<MetaAdSummary> ads) {
        return upsertAdsInternal(adAccountId, ads);
    }

    @Transactional
    public void upsertEditedCreative(
            String adAccountId,
            String metaCreativeId,
            String objectStorySpecJson,
            String headline,
            String primaryText,
            String description,
            String cta,
            String landingUrl
    ) {
        if (!hasText(adAccountId) || !hasText(metaCreativeId)) {
            return;
        }
        Instant now = Instant.now();
        MetaAdCreativeCacheEntity creative = creativeCacheRepository
                .findByAdAccountIdAndMetaCreativeId(adAccountId, metaCreativeId)
                .orElseGet(() -> MetaAdCreativeCacheEntity.createFromAd(
                        adAccountId,
                        new MetaAdSummary(null, null, null, null, null, null, metaCreativeId, null, null, null, null, landingUrl, null, null),
                        now
                ));
        creative.mergeEditedCreative(
                objectStorySpecJson,
                headline,
                primaryText,
                description,
                cta,
                landingUrl,
                now
        );
        creativeCacheRepository.save(creative);
    }

    @Transactional
    public int upsertCampaignMetrics(String adAccountId, List<MetaInsightsSummary> insights) {
        return upsertCampaignMetricsInternal(adAccountId, insights);
    }

    @Transactional
    public MetaCampaignSyncResult upsertSnapshot(
            String adAccountId,
            List<MetaCampaignSummary> campaigns,
            List<MetaAdSetSummary> adSets,
            List<MetaAdSummary> ads,
            List<MetaInsightsSummary> insights
    ) {
        int campaignCount = upsertCampaignsInternal(adAccountId, campaigns);
        int adSetCount = upsertAdSetsInternal(adAccountId, adSets);
        int adCount = upsertAdsInternal(adAccountId, ads);
        int insightCount = upsertCampaignMetricsInternal(adAccountId, insights);
        return new MetaCampaignSyncResult(adAccountId, campaignCount, adSetCount, adCount, insightCount, List.of());
    }

    private int upsertCampaignsInternal(String adAccountId, List<MetaCampaignSummary> campaigns) {
        Instant now = Instant.now();
        campaigns.stream()
                .filter(summary -> hasText(summary.id()))
                .forEach(summary -> upsertCampaign(adAccountId, summary, now));
        return campaigns.size();
    }

    private int upsertAdSetsInternal(String adAccountId, List<MetaAdSetSummary> adSets) {
        Instant now = Instant.now();
        adSets.stream()
                .filter(summary -> hasText(summary.id()) && hasText(summary.campaignId()))
                .forEach(summary -> upsertAdSet(adAccountId, summary, now));
        return adSets.size();
    }

    private int upsertAdsInternal(String adAccountId, List<MetaAdSummary> ads) {
        Instant now = Instant.now();
        ads.stream()
                .filter(summary -> hasText(summary.id()) && hasText(summary.campaignId()))
                .forEach(summary -> upsertAd(adAccountId, summary, now));
        ads.stream()
                .filter(summary -> hasText(summary.creativeId()))
                .forEach(summary -> upsertCreative(adAccountId, summary, now));
        return ads.size();
    }

    private int upsertCampaignMetricsInternal(String adAccountId, List<MetaInsightsSummary> insights) {
        Instant now = Instant.now();
        insights.stream()
                .filter(summary -> hasText(summary.campaignId()) && date(summary.dateStart()) != null && date(summary.dateStop()) != null)
                .forEach(summary -> upsertCampaignMetric(adAccountId, summary, now));
        return insights.size();
    }

    private void upsertCampaign(String adAccountId, MetaCampaignSummary summary, Instant now) {
        MetaCampaignEntity campaign = campaignRepository
                .findByAdAccountIdAndMetaCampaignId(adAccountId, summary.id())
                .orElseGet(() -> MetaCampaignEntity.create(adAccountId, summary, now));

        campaign.updateFrom(summary, now);
        launchRequestRepository.findFirstByMetaCampaignId(summary.id())
                .ifPresent(campaign::attachLaunchMetadata);
        campaignRepository.save(campaign);
    }

    private void upsertAdSet(String adAccountId, MetaAdSetSummary summary, Instant now) {
        MetaAdSetEntity adSet = adSetRepository
                .findByAdAccountIdAndMetaAdSetId(adAccountId, summary.id())
                .orElseGet(() -> MetaAdSetEntity.create(adAccountId, summary, now));

        adSet.updateFrom(summary, now);
        adSetRepository.save(adSet);
    }

    private void upsertAd(String adAccountId, MetaAdSummary summary, Instant now) {
        MetaAdEntity ad = adRepository
                .findByAdAccountIdAndMetaAdId(adAccountId, summary.id())
                .orElseGet(() -> MetaAdEntity.create(adAccountId, summary, now));

        ad.updateFrom(summary, now);
        adRepository.save(ad);
    }

    private void upsertCreative(String adAccountId, MetaAdSummary summary, Instant now) {
        MetaAdCreativeCacheEntity creative = creativeCacheRepository
                .findByAdAccountIdAndMetaCreativeId(adAccountId, summary.creativeId())
                .orElseGet(() -> MetaAdCreativeCacheEntity.createFromAd(adAccountId, summary, now));

        creative.updateFromAd(summary, now);
        creativeCacheRepository.save(creative);
    }

    private void upsertCampaignMetric(String adAccountId, MetaInsightsSummary summary, Instant now) {
        MetaCampaignMetricEntity metric = campaignMetricRepository
                .findByAdAccountIdAndMetaCampaignIdAndDateStartAndDateStop(
                        adAccountId,
                        summary.campaignId(),
                        date(summary.dateStart()),
                        date(summary.dateStop())
                )
                .orElseGet(() -> MetaCampaignMetricEntity.create(adAccountId, summary, now));

        metric.updateFrom(summary, now);
        campaignMetricRepository.save(metric);
    }

    private static boolean hasText(String value) {
        return value != null && !value.isBlank();
    }

    private static LocalDate date(String value) {
        if (!hasText(value)) {
            return null;
        }
        try {
            return LocalDate.parse(value);
        } catch (DateTimeParseException _) {
            return null;
        }
    }
}
