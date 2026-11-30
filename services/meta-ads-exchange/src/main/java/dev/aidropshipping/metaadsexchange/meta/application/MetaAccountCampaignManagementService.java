package dev.aidropshipping.metaadsexchange.meta.application;

import com.facebook.ads.sdk.APINodeList;
import com.facebook.ads.sdk.APIException;
import com.facebook.ads.sdk.Ad;
import com.facebook.ads.sdk.AdAccount;
import com.facebook.ads.sdk.AdCreative;
import com.facebook.ads.sdk.AdSet;
import com.facebook.ads.sdk.AdsActionStats;
import com.facebook.ads.sdk.AdsInsights;
import com.facebook.ads.sdk.Campaign;
import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import dev.aidropshipping.metaadsexchange.config.meta.MetaBusinessSdkProperties;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAccountEntity;
import dev.aidropshipping.metaadsexchange.web.dto.MetaAdManagementUpdateRequest;
import dev.aidropshipping.metaadsexchange.web.dto.MetaAdSetManagementUpdateRequest;
import dev.aidropshipping.metaadsexchange.web.dto.MetaCampaignManagementUpdateRequest;

import java.util.List;
import java.util.Objects;
import java.util.UUID;

@Service
@RequiredArgsConstructor
public class MetaAccountCampaignManagementService {

    private static final List<String> AD_FIELDS = List.of(
            "id",
            "account_id",
            "campaign_id",
            "adset_id",
            "name",
            "status",
            "effective_status",
            "preview_shareable_link",
            "creative{id,thumbnail_url,image_url,effective_object_story_id,object_story_id,link_url,object_url,object_story_spec}"
    );

    private static final List<String> PURCHASE_ACTION_TYPES = List.of(
            "omni_purchase",
            "purchase",
            "offsite_conversion.fb_pixel_purchase"
    );

    private final MetaAccountService accountService;
    private final MetaApiContextFactory contextFactory;
    private final MetaBusinessSdkProperties properties;
    private final MetaApiRateLimiter rateLimiter;
    private final MetaCampaignCacheService campaignCacheService;
    private final ObjectMapper objectMapper;

    public List<MetaManagedCampaignSummary> listCampaigns(UUID accountId, String ownerUserId) throws APIException {
        MetaAccountEntity account = account(accountId, ownerUserId);
        APINodeList<Campaign> campaigns = rateLimiter.call(account, "campaign.list", () ->
                contextFactory.adAccountFor(account).getCampaigns()
                        .setParam("limit", 100L)
                        .requestIdField()
                        .requestNameField()
                        .requestObjectiveField()
                        .requestStatusField()
                        .requestEffectiveStatusField()
                        .requestDailyBudgetField()
                        .requestLifetimeBudgetField()
                        .requestSpendCapField()
                        .requestCreatedTimeField()
                        .requestUpdatedTimeField()
                        .execute());

        return MetaApiPagination.collect(campaigns, account, rateLimiter, "campaign.list.page").stream()
                .map(this::toManagedCampaign)
                .toList();
    }

    public MetaManagedCampaignSummary getCampaign(UUID accountId, String ownerUserId, String campaignId)
            throws APIException {
        MetaAccountEntity account = account(accountId, ownerUserId);
        var campaign = rateLimiter.call(account, "campaign.get", () ->
                new Campaign(requireText(campaignId, "campaignId"), contextFactory.apiContextFor(account))
                        .get()
                        .requestIdField()
                        .requestAccountIdField()
                        .requestNameField()
                        .requestObjectiveField()
                        .requestStatusField()
                        .requestEffectiveStatusField()
                        .requestDailyBudgetField()
                        .requestLifetimeBudgetField()
                        .requestSpendCapField()
                        .requestCreatedTimeField()
                        .requestUpdatedTimeField()
                        .execute());
        requireMatchingAccount(account, campaign.getFieldAccountId());
        return toManagedCampaign(campaign);
    }

    public List<MetaAdSetSummary> listCampaignAdSets(UUID accountId, String ownerUserId, String campaignId)
            throws APIException {
        MetaAccountEntity account = account(accountId, ownerUserId);
        getCampaign(accountId, ownerUserId, campaignId);
        APINodeList<AdSet> adSets = rateLimiter.call(account, "adset.list", () ->
                new Campaign(requireText(campaignId, "campaignId"), contextFactory.apiContextFor(account))
                        .getAdSets()
                        .setParam("limit", 100L)
                        .requestIdField()
                        .requestCampaignIdField()
                        .requestAccountIdField()
                        .requestNameField()
                        .requestStatusField()
                        .requestEffectiveStatusField()
                        .requestDailyBudgetField()
                        .requestLifetimeBudgetField()
                        .requestStartTimeField()
                        .requestEndTimeField()
                        .execute());

        return MetaApiPagination.collect(adSets, account, rateLimiter, "adset.list.page").stream()
                .map(this::toAdSetSummary)
                .toList();
    }

    public List<MetaAdSetSummary> listAdSets(UUID accountId, String ownerUserId) throws APIException {
        MetaAccountEntity account = account(accountId, ownerUserId);
        APINodeList<AdSet> adSets = rateLimiter.call(account, "adset.account.list", () ->
                contextFactory.adAccountFor(account)
                        .getAdSets()
                        .setParam("limit", 100L)
                        .requestIdField()
                        .requestCampaignIdField()
                        .requestAccountIdField()
                        .requestNameField()
                        .requestStatusField()
                        .requestEffectiveStatusField()
                        .requestDailyBudgetField()
                        .requestLifetimeBudgetField()
                        .requestStartTimeField()
                        .requestEndTimeField()
                        .execute());

        return MetaApiPagination.collect(adSets, account, rateLimiter, "adset.account.list.page").stream()
                .map(this::toAdSetSummary)
                .toList();
    }

    public List<MetaAdSummary> listCampaignAds(UUID accountId, String ownerUserId, String campaignId)
            throws APIException {
        MetaAccountEntity account = account(accountId, ownerUserId);
        getCampaign(accountId, ownerUserId, campaignId);
        APINodeList<Ad> ads = rateLimiter.call(account, "ad.list", () ->
                new Campaign(requireText(campaignId, "campaignId"), contextFactory.apiContextFor(account))
                        .getAds()
                        .setParam("limit", 100L)
                        .requestFields(AD_FIELDS)
                        .execute());

        return MetaApiPagination.collect(ads, account, rateLimiter, "ad.list.page").stream()
                .map(this::toAdSummary)
                .toList();
    }

    public List<MetaAdSummary> listAds(UUID accountId, String ownerUserId) throws APIException {
        MetaAccountEntity account = account(accountId, ownerUserId);
        APINodeList<Ad> ads = rateLimiter.call(account, "ad.account.list", () ->
                contextFactory.adAccountFor(account)
                        .getAds()
                        .setParam("limit", 100L)
                        .requestFields(AD_FIELDS)
                        .execute());

        return MetaApiPagination.collect(ads, account, rateLimiter, "ad.account.list.page").stream()
                .map(this::toAdSummary)
                .toList();
    }

    public void verifyQualityAccount(UUID accountId, String ownerUserId) throws APIException {
        var account = account(accountId, ownerUserId);
        AdAccount profile = rateLimiter.call(account, "account.quality-metadata", () -> contextFactory.adAccountFor(account)
                .get().requestIdField().requestCurrencyField().requestTimezoneNameField().execute());
        requireMatchingAccount(account, profile.getFieldId());
        if (!Objects.equals(account.getCurrency(), profile.getFieldCurrency())
                || !Objects.equals(account.getTimezone(), profile.getFieldTimezoneName()))
            throw new IllegalArgumentException("Meta account currency or timezone changed; refresh account metadata first");
    }

    public List<MetaQualityInsightSummary> listQualityInsights(UUID accountId, String ownerUserId,
            String level, java.time.LocalDate from, java.time.LocalDate to) throws APIException {
        MetaAccountEntity account = account(accountId, ownerUserId);
        if (!List.of("campaign", "adset", "ad").contains(level) || from == null || to == null
                || from.isAfter(to) || java.time.temporal.ChronoUnit.DAYS.between(from, to) > 30
                || to.isAfter(java.time.LocalDate.now(java.time.ZoneId.of(account.getTimezone()))))
            throw new IllegalArgumentException("Quality insights require a valid level and at most 31 non-future days");
        var fields = new java.util.ArrayList<>(List.of("account_id", "account_currency", "date_start", "date_stop",
                "campaign_id", "spend", "clicks", "impressions"));
        if (!"campaign".equals(level)) fields.add("adset_id");
        if ("ad".equals(level)) fields.add("ad_id");
        APINodeList<AdsInsights> rows = rateLimiter.call(account, "insights.quality." + level, () ->
                contextFactory.adAccountFor(account).getInsights()
                        .setLevel(level).setTimeIncrement("1")
                        .setParam("time_range", java.util.Map.of("since", from.toString(), "until", to.toString()))
                        .setLimit(100L)
                        .requestFields(fields)
                        .execute());
        return MetaApiPagination.collect(rows, account, rateLimiter, "insights.quality." + level + ".page").stream()
                .map(row -> {
                    requireMatchingAccount(account, row.getFieldAccountId());
                    return new MetaQualityInsightSummary(row.getFieldAccountId(), row.getFieldAccountCurrency(),
                            row.getFieldDateStart(), row.getFieldDateStop(), row.getFieldCampaignId(),
                            row.getFieldAdsetId(), row.getFieldAdId(), row.getFieldSpend(), row.getFieldClicks(), row.getFieldImpressions());
                }).toList();
    }

    public List<MetaInsightsSummary> listCampaignInsights(UUID accountId, String ownerUserId, String datePreset)
            throws APIException {
        return listInsights(accountId, ownerUserId, datePreset, "campaign");
    }

    public List<MetaInsightsSummary> listInsights(UUID accountId, String ownerUserId, String datePreset, String level)
            throws APIException {
        return listInsights(accountId, ownerUserId, datePreset, level, null, null);
    }

    public List<MetaInsightsSummary> listInsights(UUID accountId, String ownerUserId, String datePreset, String level,
            java.time.LocalDate from, java.time.LocalDate to) throws APIException {
        if (!List.of("campaign", "adset", "ad").contains(level))
            throw new IllegalArgumentException("Unsupported Meta insights level");
        String effectiveDatePreset = hasText(datePreset) ? datePreset : "last_30d";
        MetaAccountEntity account = account(accountId, ownerUserId);
        if ((from == null) != (to == null) || (from != null &&
                (from.isAfter(to) || java.time.temporal.ChronoUnit.DAYS.between(from, to) > 30
                        || to.isAfter(java.time.LocalDate.now(java.time.ZoneId.of(account.getTimezone()))))))
            throw new IllegalArgumentException("Insights require a valid range of at most 31 non-future days");
        var fields = new java.util.ArrayList<>(List.of(
                "date_start", "date_stop", "campaign_id", "campaign_name", "spend",
                "impressions", "reach", "frequency", "clicks", "inline_link_clicks",
                "cpc", "cpm", "ctr", "actions", "action_values", "video_play_actions",
                "video_p25_watched_actions", "video_p75_watched_actions", "purchase_roas",
                "website_purchase_roas"));
        if (!"campaign".equals(level)) fields.add("adset_id");
        if ("ad".equals(level)) fields.add("ad_id");
        APINodeList<AdsInsights> insights = rateLimiter.call(account, "insights.campaign.list", () -> {
                var request = contextFactory.adAccountFor(account)
                        .getInsights()
                        .setLevel(level)
                        .setTimeIncrement("1")
                        .setUseUnifiedAttributionSetting(true)
                        .setLimit(100L)
                        .requestFields(fields);
                if (from != null) request.setParam("time_range", java.util.Map.of(
                        "since", from.toString(), "until", to.toString()));
                else request.setDatePreset(effectiveDatePreset);
                return request.execute();
        });

        return MetaApiPagination.collect(insights, account, rateLimiter, "insights.campaign.list.page").stream()
                .map(row -> new MetaInsightsSummary(
                        row.getFieldDateStart(),
                        row.getFieldDateStop(),
                        row.getFieldCampaignId(),
                        row.getFieldCampaignName(),
                        row.getFieldSpend(),
                        row.getFieldImpressions(),
                        row.getFieldReach(),
                        row.getFieldFrequency(),
                        row.getFieldClicks(),
                        row.getFieldCpc(),
                        row.getFieldCpm(),
                        row.getFieldCtr(),
                        actionValue(row.getFieldActions(), PURCHASE_ACTION_TYPES),
                        actionValue(row.getFieldActionValues(), PURCHASE_ACTION_TYPES),
                        firstValue(row.getFieldPurchaseRoas()),
                        firstValue(row.getFieldWebsitePurchaseRoas()),
                        countOrZero(row.getFieldInlineLinkClicks()),
                        countOrZero(actionValue(row.getFieldActions(), List.of("landing_page_view"))),
                        countOrZero(actionValue(row.getFieldActions(), List.of("initiate_checkout", "offsite_conversion.fb_pixel_initiate_checkout"))),
                        firstValue(row.getFieldVideoPlayActions()),
                        firstValue(row.getFieldVideoP25WatchedActions()),
                        firstValue(row.getFieldVideoP75WatchedActions()),
                        row.getFieldAdsetId(),
                        row.getFieldAdId()
                ))
                .toList();
    }

    /**
     * Status, budget and name changes are single user actions: they wait briefly for a local permit (the 5-minute refresh can drain
     * the local bucket) instead of failing at once with "Retry after 1 seconds". A Meta cooldown still fails immediately.
     */
    public MetaManagedCampaignSummary updateCampaign(UUID accountId, String ownerUserId, String campaignId,
                                                     MetaCampaignManagementUpdateRequest request) throws APIException {
        return rateLimiter.withManagementPacing(() -> pacedUpdateCampaign(accountId, ownerUserId, campaignId, request));
    }

    private MetaManagedCampaignSummary pacedUpdateCampaign(UUID accountId, String ownerUserId, String campaignId,
                                                           MetaCampaignManagementUpdateRequest request) throws APIException {
        requireWriteEnabled();
        Objects.requireNonNull(request, "request is required");
        MetaManagementWriteValidator.requireAtLeastOneField(
                hasText(request.name())
                        || hasText(request.status())
                        || request.dailyBudget() != null
                        || request.lifetimeBudget() != null
                        || request.spendCap() != null,
                "campaign update"
        );
        getCampaign(accountId, ownerUserId, campaignId);
        Campaign.APIRequestUpdate update = new Campaign(requireText(campaignId, "campaignId"), apiContext(accountId, ownerUserId))
                .update();
        if (hasText(request.name())) {
            update.setName(request.name().trim());
        }
        if (hasText(request.status())) {
            update.setStatus(MetaManagementWriteValidator.status(request.status(), "status"));
        }
        if (request.dailyBudget() != null) {
            update.setDailyBudget(MetaManagementWriteValidator.positiveBudget(request.dailyBudget(), "dailyBudget"));
        }
        if (request.lifetimeBudget() != null) {
            update.setLifetimeBudget(MetaManagementWriteValidator.positiveBudget(request.lifetimeBudget(), "lifetimeBudget"));
        }
        if (request.spendCap() != null) {
            update.setSpendCap(MetaManagementWriteValidator.positiveBudget(request.spendCap(), "spendCap"));
        }
        MetaAccountEntity account = account(accountId, ownerUserId);
        rateLimiter.call(account, "campaign.update", update::execute);
        MetaManagedCampaignSummary updated = getCampaign(accountId, ownerUserId, campaignId);
        campaignCacheService.upsertCampaigns(account.getMetaAccountId(), List.of(toCampaignCacheSummary(updated)));
        return updated;
    }

    private MetaCampaignSummary toCampaignCacheSummary(MetaManagedCampaignSummary campaign) {
        return new MetaCampaignSummary(
                campaign.id(),
                campaign.name(),
                campaign.objective(),
                campaign.status(),
                campaign.effectiveStatus(),
                campaign.createdTime()
        );
    }

    public MetaAdSetSummary updateAdSet(UUID accountId, String ownerUserId, String adSetId,
                                        MetaAdSetManagementUpdateRequest request) throws APIException {
        return rateLimiter.withManagementPacing(() -> pacedUpdateAdSet(accountId, ownerUserId, adSetId, request));
    }

    private MetaAdSetSummary pacedUpdateAdSet(UUID accountId, String ownerUserId, String adSetId,
                                              MetaAdSetManagementUpdateRequest request) throws APIException {
        requireWriteEnabled();
        Objects.requireNonNull(request, "request is required");
        MetaManagementWriteValidator.requireAtLeastOneField(
                hasText(request.name())
                        || hasText(request.status())
                        || request.dailyBudget() != null
                        || request.lifetimeBudget() != null,
                "ad set update"
        );
        getAdSet(accountId, ownerUserId, adSetId);
        AdSet.APIRequestUpdate update = new AdSet(requireText(adSetId, "adSetId"), apiContext(accountId, ownerUserId))
                .update();
        if (hasText(request.name())) {
            update.setName(request.name().trim());
        }
        if (hasText(request.status())) {
            update.setStatus(MetaManagementWriteValidator.status(request.status(), "status"));
        }
        if (request.dailyBudget() != null) {
            update.setDailyBudget(MetaManagementWriteValidator.positiveBudget(request.dailyBudget(), "dailyBudget"));
        }
        if (request.lifetimeBudget() != null) {
            update.setLifetimeBudget(MetaManagementWriteValidator.positiveBudget(request.lifetimeBudget(), "lifetimeBudget"));
        }
        MetaAccountEntity account = account(accountId, ownerUserId);
        rateLimiter.call(account, "adset.update", update::execute);
        MetaAdSetSummary updated = getAdSet(accountId, ownerUserId, adSetId);
        campaignCacheService.upsertAdSets(account.getMetaAccountId(), List.of(updated));
        return updated;
    }

    public MetaAdSummary updateAd(UUID accountId, String ownerUserId, String adId,
                                  MetaAdManagementUpdateRequest request) throws APIException {
        return rateLimiter.withManagementPacing(() -> pacedUpdateAd(accountId, ownerUserId, adId, request));
    }

    private MetaAdSummary pacedUpdateAd(UUID accountId, String ownerUserId, String adId,
                                        MetaAdManagementUpdateRequest request) throws APIException {
        requireWriteEnabled();
        Objects.requireNonNull(request, "request is required");
        MetaManagementWriteValidator.requireAtLeastOneField(
                hasText(request.name())
                        || hasText(request.status())
                        || hasCreativePatch(request),
                "ad update"
        );
        MetaAccountEntity account = account(accountId, ownerUserId);
        MetaAdSummary current = getAd(accountId, ownerUserId, adId);
        String newCreativeId = null;
        String patchedObjectStorySpecJson = null;
        if (hasCreativePatch(request)) {
            String currentCreativeId = requireText(current.creativeId(), "ad.creativeId");
            AdCreative existingCreative = getCreative(account, currentCreativeId);
            patchedObjectStorySpecJson = patchObjectStorySpec(existingCreative, request);
            AdCreative createdCreative = createEditedCreative(account, current, request, patchedObjectStorySpecJson);
            newCreativeId = requireText(metaCreativeId(createdCreative), "createdCreative.id");
        }

        Ad.APIRequestUpdate update = new Ad(requireText(adId, "adId"), contextFactory.apiContextFor(account)).update();
        if (hasText(request.name())) {
            update.setName(request.name().trim());
        }
        if (hasText(request.status())) {
            update.setStatus(MetaManagementWriteValidator.status(request.status(), "status"));
        }
        if (hasText(newCreativeId)) {
            update.setCreative("{\"creative_id\":\"" + escape(newCreativeId) + "\"}");
        }
        rateLimiter.call(account, "ad.update", update::execute);
        MetaAdSummary updated = getAd(accountId, ownerUserId, adId);
        campaignCacheService.upsertAds(account.getMetaAccountId(), List.of(updated));
        if (hasText(newCreativeId)) {
            campaignCacheService.upsertEditedCreative(
                    account.getMetaAccountId(),
                    newCreativeId,
                    patchedObjectStorySpecJson,
                    firstText(request.headline(), headlineFromSpec(patchedObjectStorySpecJson)),
                    firstText(request.primaryText(), primaryTextFromSpec(patchedObjectStorySpecJson)),
                    firstText(request.description(), descriptionFromSpec(patchedObjectStorySpecJson)),
                    firstText(request.callToActionType(), ctaFromSpec(patchedObjectStorySpecJson)),
                    firstText(request.linkUrl(), linkFromSpec(patchedObjectStorySpecJson))
            );
        }
        return updated;
    }

    public MetaAdSetSummary getAdSet(UUID accountId, String ownerUserId, String adSetId) throws APIException {
        MetaAccountEntity account = account(accountId, ownerUserId);
        var adset = rateLimiter.call(account, "adset.get", () ->
                new AdSet(requireText(adSetId, "adSetId"), contextFactory.apiContextFor(account))
                        .get()
                        .requestIdField()
                        .requestCampaignIdField()
                        .requestAccountIdField()
                        .requestNameField()
                        .requestStatusField()
                        .requestEffectiveStatusField()
                        .requestDailyBudgetField()
                        .requestLifetimeBudgetField()
                        .requestStartTimeField()
                        .requestEndTimeField()
                        .execute());
        requireMatchingAccount(account, adset.getFieldAccountId());
        return toAdSetSummary(adset);
    }

    public MetaAdSummary getAd(UUID accountId, String ownerUserId, String adId) throws APIException {
        MetaAccountEntity account = account(accountId, ownerUserId);
        var ad = rateLimiter.call(account, "ad.get", () ->
                new Ad(requireText(adId, "adId"), contextFactory.apiContextFor(account))
                        .get()
                        .requestFields(AD_FIELDS)
                        .execute());
        requireMatchingAccount(account, ad.getFieldAccountId());
        return toAdSummary(ad);
    }

    private static void requireMatchingAccount(MetaAccountEntity account, String actualAccountId) {
        if (actualAccountId == null || !actualAccountId.replaceFirst("^act_", "")
                .equals(account.getMetaAccountId().replaceFirst("^act_", "")))
            throw new IllegalArgumentException("Meta object does not belong to the selected account");
    }

    private AdCreative getCreative(MetaAccountEntity account, String creativeId) throws APIException {
        return rateLimiter.call(account, "adcreative.get", () ->
                new AdCreative(requireText(creativeId, "creativeId"), contextFactory.apiContextFor(account))
                        .get()
                        .requestIdField()
                        .requestNameField()
                        .requestObjectStorySpecField()
                        .requestObjectStoryIdField()
                        .requestEffectiveObjectStoryIdField()
                        .requestThumbnailUrlField()
                        .requestImageUrlField()
                        .requestLinkUrlField()
                        .execute());
    }

    private AdCreative createEditedCreative(
            MetaAccountEntity account,
            MetaAdSummary current,
            MetaAdManagementUpdateRequest request,
            String objectStorySpecJson
    ) throws APIException {
        String creativeName = hasText(request.name())
                ? request.name().trim() + " creative"
                : firstText(current.name(), "edited-ad") + " creative edit";
        return rateLimiter.call(account, "adcreative.create.edit", () ->
                contextFactory.adAccountFor(account)
                        .createAdCreative()
                        .setName(creativeName)
                        .setObjectStorySpec(objectStorySpecJson)
                        .execute());
    }

    String patchObjectStorySpec(AdCreative creative, MetaAdManagementUpdateRequest request) {
        String rawSpec = creative.getFieldObjectStorySpec() != null
                ? creative.getFieldObjectStorySpec().toString()
                : null;
        if (!hasText(rawSpec)) {
            throw new IllegalArgumentException("ad creative object_story_spec is required for text/link updates");
        }
        try {
            ObjectNode spec = objectNode(objectMapper.readTree(rawSpec), "object_story_spec");
            ObjectNode creativeData = editableCreativeData(spec);
            patchCreativeData(creativeData, request);
            patchCarouselCards(creativeData, request);
            return objectMapper.writeValueAsString(spec);
        } catch (JsonProcessingException exception) {
            throw new IllegalArgumentException("Invalid ad creative object_story_spec", exception);
        }
    }

    private void patchCreativeData(ObjectNode creativeData, MetaAdManagementUpdateRequest request) {
        if (hasText(request.primaryText())) {
            creativeData.put("message", request.primaryText().trim());
        }
        if (hasText(request.headline())) {
            if (creativeData.has("video_id")) {
                creativeData.put("title", request.headline().trim());
            } else {
                creativeData.put("name", request.headline().trim());
            }
        }
        if (hasText(request.description())) {
            if (creativeData.has("video_id")) {
                creativeData.put("link_description", request.description().trim());
            } else {
                creativeData.put("description", request.description().trim());
            }
        }
        if (hasText(request.linkUrl())) {
            creativeData.put("link", request.linkUrl().trim());
            objectChild(objectChild(creativeData, "call_to_action"), "value").put("link", request.linkUrl().trim());
        }
        if (hasText(request.callToActionType())) {
            objectChild(creativeData, "call_to_action").put("type", request.callToActionType().trim());
        }
    }

    private void patchCarouselCards(ObjectNode creativeData, MetaAdManagementUpdateRequest request) {
        JsonNode attachments = creativeData.get("child_attachments");
        if (!(attachments instanceof ArrayNode array)) {
            return;
        }
        for (JsonNode attachmentNode : array) {
            if (attachmentNode instanceof ObjectNode attachment) {
                patchCarouselCard(attachment, request);
            }
        }
    }

    private void patchCarouselCard(ObjectNode attachment, MetaAdManagementUpdateRequest request) {
        if (hasText(request.headline())) {
            attachment.put("name", request.headline().trim());
        }
        if (hasText(request.description())) {
            attachment.put("description", request.description().trim());
        }
        if (hasText(request.linkUrl())) {
            attachment.put("link", request.linkUrl().trim());
            objectChild(objectChild(attachment, "call_to_action"), "value").put("link", request.linkUrl().trim());
        }
        if (hasText(request.callToActionType())) {
            objectChild(attachment, "call_to_action").put("type", request.callToActionType().trim());
        }
    }

    private ObjectNode editableCreativeData(ObjectNode spec) {
        JsonNode linkData = spec.get("link_data");
        if (linkData instanceof ObjectNode object) {
            return object;
        }
        JsonNode videoData = spec.get("video_data");
        if (videoData instanceof ObjectNode object) {
            return object;
        }
        JsonNode templateData = spec.get("template_data");
        if (templateData instanceof ObjectNode object) {
            return object;
        }
        throw new IllegalArgumentException(
                "ad creative object_story_spec must contain link_data, video_data or template_data for text/link updates");
    }

    private AdAccount adAccount(UUID accountId, String ownerUserId) {
        return contextFactory.adAccountFor(account(accountId, ownerUserId));
    }

    private com.facebook.ads.sdk.APIContext apiContext(UUID accountId, String ownerUserId) {
        return contextFactory.apiContextFor(account(accountId, ownerUserId));
    }

    private MetaAccountEntity account(UUID accountId, String ownerUserId) {
        return accountService.getForRemoteCall(accountId, ownerUserId);
    }

    private void requireWriteEnabled() {
        if (!properties.writeEnabled()) {
            throw new IllegalStateException("Meta write operations are disabled");
        }
    }

    private MetaManagedCampaignSummary toManagedCampaign(Campaign campaign) {
        return new MetaManagedCampaignSummary(
                campaign.getId(),
                campaign.getFieldName(),
                campaign.getFieldObjective(),
                campaign.getFieldStatus() != null ? campaign.getFieldStatus().toString() : null,
                campaign.getFieldEffectiveStatus() != null ? campaign.getFieldEffectiveStatus().toString() : null,
                campaign.getFieldDailyBudget(),
                campaign.getFieldLifetimeBudget(),
                campaign.getFieldSpendCap(),
                campaign.getFieldCreatedTime(),
                campaign.getFieldUpdatedTime()
        );
    }

    private MetaAdSetSummary toAdSetSummary(AdSet adSet) {
        return new MetaAdSetSummary(
                adSet.getId(),
                adSet.getFieldCampaignId(),
                adSet.getFieldName(),
                adSet.getFieldStatus() != null ? adSet.getFieldStatus().toString() : null,
                adSet.getFieldEffectiveStatus() != null ? adSet.getFieldEffectiveStatus().toString() : null,
                adSet.getFieldDailyBudget(),
                adSet.getFieldLifetimeBudget(),
                adSet.getFieldStartTime(),
                adSet.getFieldEndTime()
        );
    }

    private MetaAdSummary toAdSummary(Ad ad) {
        return new MetaAdSummary(
                ad.getId(),
                ad.getFieldCampaignId(),
                ad.getFieldAdsetId(),
                ad.getFieldName(),
                ad.getFieldStatus() != null ? ad.getFieldStatus().toString() : null,
                ad.getFieldEffectiveStatus() != null ? ad.getFieldEffectiveStatus().toString() : null,
                creativeId(ad.getFieldCreative()),
                creativeThumbnailUrl(ad.getFieldCreative()),
                creativeImageUrl(ad.getFieldCreative()),
                effectiveObjectStoryId(ad.getFieldCreative()),
                objectStoryId(ad.getFieldCreative()),
                linkUrl(ad.getFieldCreative()),
                objectUrl(ad.getFieldCreative()),
                ad.getFieldPreviewShareableLink()
        );
    }

    private static String creativeId(AdCreative creative) {
        return creative != null ? creative.getId() : null;
    }

    private static String creativeThumbnailUrl(AdCreative creative) {
        return creative != null ? creative.getFieldThumbnailUrl() : null;
    }

    private static String creativeImageUrl(AdCreative creative) {
        return creative != null ? creative.getFieldImageUrl() : null;
    }

    private static String effectiveObjectStoryId(AdCreative creative) {
        return creative != null ? creative.getFieldEffectiveObjectStoryId() : null;
    }

    private static String objectStoryId(AdCreative creative) {
        return creative != null ? creative.getFieldObjectStoryId() : null;
    }

    private static String linkUrl(AdCreative creative) {
        return creative != null ? creative.getFieldLinkUrl() : null;
    }

    private static String objectUrl(AdCreative creative) {
        return creative != null ? creative.getFieldObjectUrl() : null;
    }

    private static String metaCreativeId(AdCreative creative) {
        if (creative == null) {
            return null;
        }
        return hasText(creative.getId()) ? creative.getId() : creative.getFieldId();
    }

    private static boolean hasCreativePatch(MetaAdManagementUpdateRequest request) {
        return hasText(request.primaryText())
                || hasText(request.headline())
                || hasText(request.description())
                || hasText(request.linkUrl())
                || hasText(request.callToActionType());
    }

    private ObjectNode objectNode(JsonNode node, String fieldName) {
        if (node instanceof ObjectNode object) {
            return object;
        }
        throw new IllegalArgumentException(fieldName + " must be a JSON object");
    }

    private ObjectNode objectChild(ObjectNode parent, String fieldName) {
        JsonNode existing = parent.get(fieldName);
        if (existing instanceof ObjectNode object) {
            return object;
        }
        ObjectNode created = objectMapper.createObjectNode();
        parent.set(fieldName, created);
        return created;
    }

    private String headlineFromSpec(String objectStorySpecJson) {
        JsonNode data = editableCreativeDataOrMissing(objectStorySpecJson);
        return firstText(text(data, "name"), text(data, "title"));
    }

    private String primaryTextFromSpec(String objectStorySpecJson) {
        return text(editableCreativeDataOrMissing(objectStorySpecJson), "message");
    }

    private String descriptionFromSpec(String objectStorySpecJson) {
        JsonNode data = editableCreativeDataOrMissing(objectStorySpecJson);
        return firstText(text(data, "description"), text(data, "link_description"));
    }

    private String ctaFromSpec(String objectStorySpecJson) {
        return text(editableCreativeDataOrMissing(objectStorySpecJson).path("call_to_action"), "type");
    }

    private String linkFromSpec(String objectStorySpecJson) {
        JsonNode data = editableCreativeDataOrMissing(objectStorySpecJson);
        return firstText(text(data, "link"), text(data.path("call_to_action").path("value"), "link"));
    }

    private JsonNode editableCreativeDataOrMissing(String objectStorySpecJson) {
        if (!hasText(objectStorySpecJson)) {
            return objectMapper.createObjectNode();
        }
        try {
            JsonNode spec = objectMapper.readTree(objectStorySpecJson);
            for (String field : List.of("link_data", "video_data", "template_data")) {
                JsonNode data = spec.path(field);
                if (data.isObject()) {
                    return data;
                }
            }
            return objectMapper.createObjectNode();
        } catch (JsonProcessingException _) {
            return objectMapper.createObjectNode();
        }
    }

    private static String text(JsonNode node, String fieldName) {
        JsonNode value = node.path(fieldName);
        return value.isTextual() && hasText(value.asText()) ? value.asText() : null;
    }

    private static String firstText(String candidate, String fallback) {
        return hasText(candidate) ? candidate.trim() : fallback;
    }

    private static String escape(String value) {
        return value.replace("\\", "\\\\").replace("\"", "\\\"");
    }

    private static String actionValue(List<AdsActionStats> stats, List<String> actionTypes) {
        if (stats == null || stats.isEmpty()) {
            return null;
        }
        for (String actionType : actionTypes) {
            for (AdsActionStats stat : stats) {
                if (actionType.equals(stat.getFieldActionType())) {
                    return stat.getFieldValue();
                }
            }
        }
        return null;
    }

    private static String firstValue(List<AdsActionStats> stats) {
        if (stats == null || stats.isEmpty()) {
            return null;
        }
        return stats.getFirst().getFieldValue();
    }

    /** Meta omits zero-count actions in daily insights; these fields are explicitly requested above. */
    private static String countOrZero(String value) {
        return hasText(value) ? value : "0";
    }

    private static String requireText(String value, String fieldName) {
        if (!hasText(value)) {
            throw new IllegalArgumentException(fieldName + " is required");
        }
        return value;
    }

    private static boolean hasText(String value) {
        return value != null && !value.isBlank();
    }
}
