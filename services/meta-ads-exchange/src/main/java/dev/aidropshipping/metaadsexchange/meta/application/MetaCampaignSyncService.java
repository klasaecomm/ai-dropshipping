package dev.aidropshipping.metaadsexchange.meta.application;

import com.facebook.ads.sdk.APIException;
import lombok.RequiredArgsConstructor;
import org.springframework.beans.factory.annotation.Value;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAccountEntity;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAccountRepository;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAccountStatus;

import java.time.Duration;
import java.util.ArrayList;
import java.util.List;

@Service
@RequiredArgsConstructor
public class MetaCampaignSyncService {

    private static final Logger LOGGER = LoggerFactory.getLogger(MetaCampaignSyncService.class);

    private final MetaAccountRepository accountRepository;
    private final MetaAccountCampaignManagementService campaignManagementService;
    private final MetaCampaignCacheService campaignCacheService;

    @Value("${app.meta.campaign-refresh-section-delay:PT0S}")
    private Duration sectionDelay = Duration.ZERO;

    public MetaCampaignSyncResult refreshCampaigns() {
        List<MetaAccountEntity> accounts = accountRepository.findAllByStatus(MetaAccountStatus.ACTIVE);
        if (accounts.isEmpty()) {
            return new MetaCampaignSyncResult("active-meta-accounts", 0, 0, 0, 0, List.of());
        }

        List<String> failedSections = new ArrayList<>();
        int campaignCount = 0;
        int adSetCount = 0;
        int adCount = 0;
        int insightCount = 0;

        for (MetaAccountEntity account : accounts) {
            String adAccountId = account.getMetaAccountId();
            String accountLabel = account.getId().toString();
            campaignCount += refreshSection(accountLabel + ":campaigns", failedSections, () -> {
                List<MetaCampaignSummary> campaigns = campaignManagementService
                        .listCampaigns(account.getId(), account.getOwnerUserId())
                        .stream()
                        .map(this::toCampaignSummary)
                        .toList();
                return campaignCacheService.upsertCampaigns(adAccountId, campaigns);
            });
            pauseBetweenSections();
            adSetCount += refreshSection(accountLabel + ":adSets", failedSections, () -> {
                List<MetaAdSetSummary> adSets = campaignManagementService.listAdSets(
                        account.getId(),
                        account.getOwnerUserId()
                );
                return campaignCacheService.upsertAdSets(adAccountId, adSets);
            });
            pauseBetweenSections();
            adCount += refreshSection(accountLabel + ":ads", failedSections, () -> {
                List<MetaAdSummary> ads = campaignManagementService.listAds(
                        account.getId(),
                        account.getOwnerUserId()
                );
                return campaignCacheService.upsertAds(adAccountId, ads);
            });
            pauseBetweenSections();
            insightCount += refreshSection(accountLabel + ":campaignInsights", failedSections, () -> {
                List<MetaInsightsSummary> insights = campaignManagementService
                        .listCampaignInsights(account.getId(), account.getOwnerUserId(), "last_30d");
                return campaignCacheService.upsertCampaignMetrics(adAccountId, insights);
            });
        }

        return new MetaCampaignSyncResult("active-meta-accounts", campaignCount, adSetCount, adCount, insightCount, failedSections);
    }

    private int refreshSection(String section, List<String> failedSections, MetaSyncSection sectionRefresh) {
        try {
            return sectionRefresh.refresh();
        } catch (MetaApiRateLimitException exception) {
            LOGGER.info(
                    "Meta {} refresh throttled locally. Retrying after {} seconds",
                    section,
                    exception.retryAfter().toSeconds()
            );
            pause(exception.retryAfter().plusSeconds(1));
            try {
                return sectionRefresh.refresh();
            } catch (APIException retryException) {
                failedSections.add(section);
                logMetaApiFailure(section, "refresh failed while calling Meta API after local throttle retry", retryException);
                return 0;
            } catch (RuntimeException retryException) {
                failedSections.add(section);
                LOGGER.warn("Meta {} refresh failed after local throttle retry", section, retryException);
                return 0;
            }
        } catch (APIException exception) {
            failedSections.add(section);
            logMetaApiFailure(section, "refresh failed while calling Meta API", exception);
            return 0;
        } catch (RuntimeException exception) {
            failedSections.add(section);
            LOGGER.warn("Meta {} refresh failed", section, exception);
            return 0;
        }
    }

    private void logMetaApiFailure(String section, String action, APIException exception) {
        MetaApiErrorClassifier.MetaApiFailure failure = MetaApiErrorClassifier.classify(exception);
        LOGGER.warn(
                "Meta {} {} failureCode={} metaCode={} metaSubcode={} fbtraceId={} advice={} payload={}",
                section,
                action,
                failure.code(),
                failure.metaCode(),
                failure.metaSubcode(),
                failure.fbTraceId(),
                failure.advice(),
                failure.payload()
        );
    }

    private void pauseBetweenSections() {
        if (sectionDelay == null || sectionDelay.isZero() || sectionDelay.isNegative()) {
            return;
        }
        pause(sectionDelay);
    }

    private void pause(Duration delay) {
        if (delay == null || delay.isZero() || delay.isNegative()) {
            return;
        }
        try {
            Thread.sleep(delay.toMillis());
        } catch (InterruptedException exception) {
            Thread.currentThread().interrupt();
            throw new IllegalStateException("Meta campaign sync interrupted", exception);
        }
    }

    private MetaCampaignSummary toCampaignSummary(MetaManagedCampaignSummary campaign) {
        return new MetaCampaignSummary(
                campaign.id(),
                campaign.name(),
                campaign.objective(),
                campaign.status(),
                campaign.effectiveStatus(),
                campaign.createdTime()
        );
    }

    @FunctionalInterface
    private interface MetaSyncSection {
        int refresh() throws APIException;
    }
}
