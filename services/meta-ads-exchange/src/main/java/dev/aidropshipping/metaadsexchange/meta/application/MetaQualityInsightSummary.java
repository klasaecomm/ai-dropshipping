package dev.aidropshipping.metaadsexchange.meta.application;

/** Daily provider observation. No purchases inferred from Meta's modeled attribution. */
public record MetaQualityInsightSummary(String accountId, String currency, String dateStart, String dateStop,
        String campaignId, String adsetId, String adId, String spend, String clicks, String impressions) {}
