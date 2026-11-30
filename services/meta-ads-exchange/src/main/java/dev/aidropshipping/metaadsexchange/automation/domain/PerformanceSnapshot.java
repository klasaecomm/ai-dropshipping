package dev.aidropshipping.metaadsexchange.automation.domain;

public record PerformanceSnapshot(
        String adSetId,
        String campaignId,
        String countryCode,
        String creativeId,
        MarketingMetrics current,
        MarketingMetrics previous
) {
}
