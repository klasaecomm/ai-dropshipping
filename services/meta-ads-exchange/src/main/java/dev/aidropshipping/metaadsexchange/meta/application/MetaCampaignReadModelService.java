package dev.aidropshipping.metaadsexchange.meta.application;

import lombok.RequiredArgsConstructor;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAdEntity;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAdCreativeCacheEntity;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAdCreativeCacheRepository;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAdRepository;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAdSetEntity;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAdSetRepository;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAccountEntity;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaCampaignEntity;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaCampaignRepository;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaCreativeEntity;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaCreativeRepository;

import java.time.Instant;
import java.util.Comparator;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.Locale;
import java.util.function.Function;
import java.util.stream.Collectors;

@Service
@RequiredArgsConstructor
public class MetaCampaignReadModelService {

    private final MetaAccountService accountService;
    private final MetaCampaignBusinessBindingService businessBindingService;
    private final MetaCampaignRepository campaignRepository;
    private final MetaAdSetRepository adSetRepository;
    private final MetaAdRepository adRepository;
    private final MetaAdCreativeCacheRepository creativeCacheRepository;
    private final MetaCreativeRepository creativeRepository;

    @Transactional(readOnly = true)
    public Page<MetaManagedCampaignSummary> listCampaigns(
            UUID accountId,
            String ownerUserId,
            String search,
            String status,
            String effectiveStatus,
            Pageable pageable
    ) {
        MetaAccountEntity account = accountService.get(accountId, ownerUserId);
        var page = campaignRepository.findAllByFilters(
                        account.getMetaAccountId(),
                        searchPattern(search),
                        normalizeUpper(status),
                        normalizeUpper(effectiveStatus),
                        pageable
                );
        var bindings = businessBindingService.resolve(accountId, ownerUserId, account.getMetaAccountId(), page.getContent());
        return page.map(campaign -> toCampaignSummary(campaign).withBusinessBinding(bindings.get(campaign.getMetaCampaignId())));
    }

    @Transactional(readOnly = true)
    public MetaManagedCampaignSummary getCampaign(UUID accountId, String ownerUserId, String campaignId) {
        MetaAccountEntity account = accountService.get(accountId, ownerUserId);
        var campaign = campaignRepository.findByAdAccountIdAndMetaCampaignId(
                        account.getMetaAccountId(),
                        requireText(campaignId, "campaignId")
                )
                .orElseThrow(() -> new MetaResourceNotFoundException("Meta campaign not found in local cache: " + campaignId));
        var bindings = businessBindingService.resolve(accountId, ownerUserId, account.getMetaAccountId(), List.of(campaign));
        return toCampaignSummary(campaign).withBusinessBinding(bindings.get(campaign.getMetaCampaignId()));
    }

    @Transactional(readOnly = true)
    public Page<MetaAdSetSummary> listAdSets(
            UUID accountId,
            String ownerUserId,
            String search,
            String campaignId,
            String status,
            String effectiveStatus,
            Pageable pageable
    ) {
        MetaAccountEntity account = accountService.get(accountId, ownerUserId);
        return adSetRepository.findAllByFilters(
                        account.getMetaAccountId(),
                        searchPattern(search),
                        normalize(campaignId),
                        normalizeUpper(status),
                        normalizeUpper(effectiveStatus),
                        pageable
                )
                .map(MetaCampaignReadModelService::toAdSetSummary);
    }

    @Transactional(readOnly = true)
    public List<MetaAdSetSummary> listCampaignAdSets(UUID accountId, String ownerUserId, String campaignId) {
        MetaAccountEntity account = accountService.get(accountId, ownerUserId);
        return adSetRepository.findAllByAdAccountIdAndMetaCampaignIdOrderByNameAsc(
                        account.getMetaAccountId(),
                        requireText(campaignId, "campaignId")
                )
                .stream()
                .map(MetaCampaignReadModelService::toAdSetSummary)
                .toList();
    }

    @Transactional(readOnly = true)
    public List<MetaAdSummary> listCampaignAds(UUID accountId, String ownerUserId, String campaignId) {
        MetaAccountEntity account = accountService.get(accountId, ownerUserId);
        return adRepository.findAllByAdAccountIdAndMetaCampaignIdOrderByNameAsc(
                        account.getMetaAccountId(),
                        requireText(campaignId, "campaignId")
                )
                .stream()
                .map(MetaCampaignReadModelService::toAdSummary)
                .toList();
    }

    @Transactional(readOnly = true)
    public MetaCampaignHierarchySummary getCampaignHierarchy(UUID accountId, String ownerUserId, String campaignId) {
        MetaAccountEntity account = accountService.get(accountId, ownerUserId);
        String effectiveCampaignId = requireText(campaignId, "campaignId");
        MetaCampaignEntity campaign = campaignRepository.findByAdAccountIdAndMetaCampaignId(
                        account.getMetaAccountId(),
                        effectiveCampaignId
                )
                .orElseThrow(() -> new MetaResourceNotFoundException("Meta campaign not found in local cache: " + effectiveCampaignId));
        List<MetaAdSetEntity> adSets = adSetRepository.findAllByAdAccountIdAndMetaCampaignIdOrderByNameAsc(
                account.getMetaAccountId(),
                effectiveCampaignId
        );
        List<MetaAdEntity> ads = adRepository.findAllByAdAccountIdAndMetaCampaignIdOrderByNameAsc(
                account.getMetaAccountId(),
                effectiveCampaignId
        );

        Map<String, MetaAdCreativeCacheSummary> creatives = creativeSummaries(account.getMetaAccountId(), ads);
        Map<String, List<MetaCampaignHierarchyAdSummary>> adsByAdSetId = ads.stream()
                .filter(ad -> hasText(ad.getMetaAdSetId()))
                .map(ad -> toHierarchyAd(ad, creatives))
                .collect(Collectors.groupingBy(ad -> ad.ad().adSetId()));
        List<MetaCampaignHierarchyAdSetSummary> hierarchyAdSets = adSets.stream()
                .map(adSet -> new MetaCampaignHierarchyAdSetSummary(
                        toAdSetSummary(adSet),
                        adsByAdSetId.getOrDefault(adSet.getMetaAdSetId(), List.of())
                ))
                .toList();
        HashSet<String> knownAdSetIds = adSets.stream()
                .map(MetaAdSetEntity::getMetaAdSetId)
                .filter(MetaCampaignReadModelService::hasText)
                .collect(Collectors.toCollection(HashSet::new));
        List<MetaCampaignHierarchyAdSummary> unassignedAds = ads.stream()
                .filter(ad -> !hasText(ad.getMetaAdSetId()) || !knownAdSetIds.contains(ad.getMetaAdSetId()))
                .map(ad -> toHierarchyAd(ad, creatives))
                .toList();

        var bindings = businessBindingService.resolve(accountId, ownerUserId, account.getMetaAccountId(), List.of(campaign));
        return new MetaCampaignHierarchySummary(
                toCampaignSummary(campaign).withBusinessBinding(bindings.get(campaign.getMetaCampaignId())),
                hierarchyAdSets,
                unassignedAds,
                adSets.size(),
                ads.size(),
                creatives.size(),
                latestSyncedAt(campaign, adSets, ads, creatives)
        );
    }

    private static String normalize(String value) {
        return value != null && !value.isBlank() ? value.trim() : null;
    }

    private static String normalizeUpper(String value) {
        String normalized = normalize(value);
        return normalized != null ? normalized.toUpperCase(Locale.ROOT) : null;
    }

    private static String searchPattern(String value) {
        String normalized = normalize(value);
        return normalized != null ? "%" + normalized.toLowerCase(Locale.ROOT) + "%" : null;
    }

    private static String requireText(String value, String fieldName) {
        if (value == null || value.isBlank()) {
            throw new IllegalArgumentException(fieldName + " is required");
        }
        return value.trim();
    }

    private Map<String, MetaAdCreativeCacheSummary> creativeSummaries(String adAccountId, List<MetaAdEntity> ads) {
        List<String> creativeIds = ads.stream()
                .map(MetaAdEntity::getCreativeId)
                .filter(MetaCampaignReadModelService::hasText)
                .distinct()
                .toList();
        if (creativeIds.isEmpty()) {
            return Map.of();
        }
        Map<String, MetaAdCreativeCacheEntity> cached = creativeCacheRepository
                .findAllByAdAccountIdAndMetaCreativeIdIn(adAccountId, creativeIds)
                .stream()
                .collect(Collectors.toMap(MetaAdCreativeCacheEntity::getMetaCreativeId, Function.identity()));
        Map<String, MetaCreativeEntity> local = creativeRepository.findAllByMetaCreativeIdIn(creativeIds)
                .stream()
                .collect(Collectors.toMap(MetaCreativeEntity::getMetaCreativeId, Function.identity(), (first, _) -> first));
        return creativeIds.stream()
                .collect(Collectors.toMap(Function.identity(), id -> toCreativeSummary(id, cached.get(id), local.get(id))));
    }

    private static MetaCampaignHierarchyAdSummary toHierarchyAd(
            MetaAdEntity ad,
            Map<String, MetaAdCreativeCacheSummary> creatives
    ) {
        MetaAdSummary summary = toAdSummary(ad);
        return new MetaCampaignHierarchyAdSummary(summary, creatives.get(summary.creativeId()));
    }

    private static MetaAdCreativeCacheSummary toCreativeSummary(
            String creativeId,
            MetaAdCreativeCacheEntity cached,
            MetaCreativeEntity local
    ) {
        return new MetaAdCreativeCacheSummary(
                creativeId,
                cached != null ? cached.getPageId() : null,
                cached != null ? cached.getPageName() : null,
                local != null && local.getFormat() != null ? local.getFormat().name() : cached != null ? cached.getFormat() : null,
                firstText(local != null ? local.getHeadline() : null, cached != null ? cached.getHeadline() : null),
                firstText(local != null ? local.getPrimaryText() : null, cached != null ? cached.getPrimaryText() : null),
                firstText(local != null ? local.getDescription() : null, cached != null ? cached.getDescription() : null),
                firstText(local != null ? local.getCta() : null, cached != null ? cached.getCta() : null),
                firstText(local != null ? local.getLandingUrl() : null, cached != null ? cached.getLandingUrl() : null),
                cached != null ? cached.getImageUrl() : null,
                cached != null ? cached.getThumbnailUrl() : null,
                cached != null ? cached.getVideoId() : null,
                cached != null ? cached.getObjectStoryId() : null,
                cached != null ? cached.getEffectiveObjectStoryId() : null,
                cached != null ? cached.getPreviewShareableLink() : null,
                firstText(local != null ? local.getObjectStorySpecJson() : null, cached != null ? cached.getObjectStorySpecJson() : null),
                cached != null && cached.getLastSyncedAt() != null ? cached.getLastSyncedAt().toString() : null
        );
    }

    private static String latestSyncedAt(
            MetaCampaignEntity campaign,
            List<MetaAdSetEntity> adSets,
            List<MetaAdEntity> ads,
            Map<String, MetaAdCreativeCacheSummary> creatives
    ) {
        return java.util.stream.Stream.concat(
                        java.util.stream.Stream.of(campaign.getLastSyncedAt()),
                        java.util.stream.Stream.concat(
                                adSets.stream().map(MetaAdSetEntity::getLastSyncedAt),
                                java.util.stream.Stream.concat(
                                        ads.stream().map(MetaAdEntity::getLastSyncedAt),
                                        creatives.values().stream()
                                                .map(MetaAdCreativeCacheSummary::lastSyncedAt)
                                                .filter(MetaCampaignReadModelService::hasText)
                                                .map(Instant::parse)
                                )
                        )
                )
                .filter(java.util.Objects::nonNull)
                .max(Comparator.naturalOrder())
                .map(Instant::toString)
                .orElse(null);
    }

    private static String firstText(String candidate, String fallback) {
        return hasText(candidate) ? candidate : fallback;
    }

    private static boolean hasText(String value) {
        return value != null && !value.isBlank();
    }

    private static MetaManagedCampaignSummary toCampaignSummary(MetaCampaignEntity campaign) {
        return new MetaManagedCampaignSummary(
                campaign.getMetaCampaignId(),
                campaign.getName(),
                campaign.getObjective(),
                campaign.getStatus(),
                campaign.getEffectiveStatus(),
                null,
                null,
                null,
                campaign.getCreatedTime(),
                campaign.getLastSyncedAt() != null ? campaign.getLastSyncedAt().toString() : null
        );
    }

    private static MetaAdSetSummary toAdSetSummary(MetaAdSetEntity adSet) {
        return new MetaAdSetSummary(
                adSet.getMetaAdSetId(),
                adSet.getMetaCampaignId(),
                adSet.getName(),
                adSet.getStatus(),
                adSet.getEffectiveStatus(),
                adSet.getDailyBudget() != null ? adSet.getDailyBudget().toString() : null,
                adSet.getLifetimeBudget() != null ? adSet.getLifetimeBudget().toString() : null,
                adSet.getStartTime(),
                adSet.getEndTime()
        );
    }

    private static MetaAdSummary toAdSummary(MetaAdEntity ad) {
        return new MetaAdSummary(
                ad.getMetaAdId(),
                ad.getMetaCampaignId(),
                ad.getMetaAdSetId(),
                ad.getName(),
                ad.getStatus(),
                ad.getEffectiveStatus(),
                ad.getCreativeId(),
                ad.getCreativeThumbnailUrl(),
                ad.getCreativeImageUrl(),
                ad.getEffectiveObjectStoryId(),
                ad.getObjectStoryId(),
                ad.getLinkUrl(),
                ad.getObjectUrl(),
                ad.getPreviewShareableLink()
        );
    }
}
