package dev.aidropshipping.metaadsexchange.meta.application;

import com.facebook.ads.sdk.APIException;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAccountEntity;

import java.util.List;
import java.util.UUID;

@Service
@RequiredArgsConstructor
public class MetaCampaignDetailsRefreshService {

    private final MetaAccountService accountService;
    private final MetaAccountCampaignManagementService managementService;
    private final MetaCampaignCacheService cacheService;

    public MetaCampaignDetailsRefreshResult refresh(UUID accountId, String ownerUserId, String campaignId)
            throws APIException {
        String effectiveCampaignId = requireText(campaignId, "campaignId");
        MetaAccountEntity account = accountService.getForRemoteCall(accountId, ownerUserId);
        MetaManagedCampaignSummary campaign = managementService.getCampaign(accountId, ownerUserId, effectiveCampaignId);
        List<MetaAdSetSummary> adSets = managementService.listCampaignAdSets(accountId, ownerUserId, effectiveCampaignId);
        List<MetaAdSummary> ads = managementService.listCampaignAds(accountId, ownerUserId, effectiveCampaignId);

        cacheService.upsertSnapshot(
                account.getMetaAccountId(),
                List.of(toCampaignSummary(campaign)),
                adSets,
                ads,
                List.of()
        );

        return new MetaCampaignDetailsRefreshResult(campaign, adSets, ads);
    }

    private static MetaCampaignSummary toCampaignSummary(MetaManagedCampaignSummary campaign) {
        return new MetaCampaignSummary(
                campaign.id(),
                campaign.name(),
                campaign.objective(),
                campaign.status(),
                campaign.effectiveStatus(),
                campaign.createdTime()
        );
    }

    private static String requireText(String value, String fieldName) {
        if (value == null || value.isBlank()) {
            throw new IllegalArgumentException(fieldName + " is required");
        }
        return value.trim();
    }
}
