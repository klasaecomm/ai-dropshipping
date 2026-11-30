package dev.aidropshipping.metaadsexchange.meta.application;

public record MetaInsightsSummary(
        String dateStart,
        String dateStop,
        String campaignId,
        String campaignName,
        String spend,
        String impressions,
        String reach,
        String frequency,
        String clicks,
        String cpc,
        String cpm,
        String ctr,
        String purchases,
        String purchaseValue,
        String purchaseRoas,
        String websitePurchaseRoas,
        String inlineLinkClicks,
        String landingPageViews,
        String initiateCheckouts,
        String videoPlays,
        String videoP25Views,
        String videoP75Views,
        String adsetId,
        String adId
) {
}
