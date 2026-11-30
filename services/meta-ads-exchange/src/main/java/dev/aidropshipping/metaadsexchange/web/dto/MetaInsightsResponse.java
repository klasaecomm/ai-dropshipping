package dev.aidropshipping.metaadsexchange.web.dto;

public record MetaInsightsResponse(
        String dateStart,
        String dateStop,
        String campaignId,
        String campaignName,
        String spend,
        String impressions,
        String clicks,
        String cpc,
        String cpm,
        String ctr,
        String purchases,
        String purchaseValue,
        String purchaseRoas,
        String websitePurchaseRoas,
        String reach,
        String frequency,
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
