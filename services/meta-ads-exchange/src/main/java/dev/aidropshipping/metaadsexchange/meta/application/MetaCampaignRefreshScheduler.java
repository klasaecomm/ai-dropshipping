package dev.aidropshipping.metaadsexchange.meta.application;

import lombok.RequiredArgsConstructor;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

@Component
@RequiredArgsConstructor
@ConditionalOnProperty(prefix = "app.meta", name = "campaign-refresh-enabled", havingValue = "true", matchIfMissing = true)
public class MetaCampaignRefreshScheduler {

    private static final Logger LOGGER = LoggerFactory.getLogger(MetaCampaignRefreshScheduler.class);

    private final MetaCampaignSyncService syncService;

    @Scheduled(fixedDelayString = "${app.meta.campaign-refresh-delay-ms:60000}")
    public void refreshCampaigns() {
        try {
            MetaCampaignSyncResult result = syncService.refreshCampaigns();
            if (result.hasFailures()) {
                LOGGER.warn(
                        "Refreshed Meta snapshot for ad account {} with failed sections {}: campaigns={}, adSets={}, ads={}, insightRows={}",
                        result.adAccountId(),
                        result.failedSections(),
                        result.refreshedCampaigns(),
                        result.refreshedAdSets(),
                        result.refreshedAds(),
                        result.refreshedInsightRows()
                );
            } else {
                LOGGER.info(
                        "Refreshed Meta snapshot for ad account {}: campaigns={}, adSets={}, ads={}, insightRows={}",
                        result.adAccountId(),
                        result.refreshedCampaigns(),
                        result.refreshedAdSets(),
                        result.refreshedAds(),
                        result.refreshedInsightRows()
                );
            }
        } catch (MetaAdAccountNotConfiguredException _) {
            LOGGER.debug("Meta campaign refresh skipped because ad account is not configured");
        } catch (RuntimeException exception) {
            LOGGER.warn("Meta campaign refresh failed", exception);
        }
    }
}
