package dev.aidropshipping.metaadsexchange.meta.application;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.facebook.ads.sdk.AdAccount;
import com.facebook.ads.sdk.APIException;
import com.facebook.ads.sdk.Ad;
import com.facebook.ads.sdk.AdSet;
import com.facebook.ads.sdk.Campaign;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import dev.aidropshipping.metaadsexchange.config.meta.MetaBusinessSdkProperties;
import dev.aidropshipping.metaadsexchange.automation.domain.CampaignPreset;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAccountEntity;
import dev.aidropshipping.metaadsexchange.web.dto.MetaAdManagementUpdateRequest;
import dev.aidropshipping.metaadsexchange.web.dto.MetaAdSetManagementUpdateRequest;

import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

@Service
@RequiredArgsConstructor
public class MetaAdManagementService {

    private static final Campaign.EnumStatus TEST_CAMPAIGN_STATUS = Campaign.EnumStatus.VALUE_PAUSED;

    private final MetaBusinessSdkProperties properties;
    private final MetaAccountService accountService;
    private final MetaApiContextFactory contextFactory;
    private final MetaAccountCampaignManagementService campaignManagementService;
    private final MetaGraphApiClient graphApiClient;
    private final MetaTokenEncryptionService encryptionService;
    private final ObjectMapper objectMapper;
    private final MetaApiRateLimiter rateLimiter;
    private final MetaCountryCopyService countryCopyService;
    private final MetaOperationJournal journal;

    public long currentDailyBudget(java.util.UUID accountId, String owner, String adsetId, String campaignId) {
        try {
            var current = campaignManagementService.getAdSet(accountId, owner, adsetId);
            if (current == null || !adsetId.equals(current.id()) || !campaignId.equals(current.campaignId()))
                throw new IllegalArgumentException("Current Meta ad set does not match the recommendation target");
            long budget = Long.parseLong(current.dailyBudget());
            if (budget <= 0 || (current.lifetimeBudget() != null && !current.lifetimeBudget().equals("0")))
                throw new IllegalArgumentException("This ad set does not use a positive daily budget");
            return budget;
        } catch (APIException exception) {
            throw new IllegalArgumentException("Unable to confirm the current Meta daily budget", exception);
        }
    }

    public MetaAdManagementResult execute(MetaAdsCommand command) {
        if (command == null || command.type() == null) {
            return MetaAdManagementResult.failed("Missing Meta ads command type");
        }

        return switch (command.type()) {
            case CREATE_CAMPAIGN -> createCampaign(command);
            case PAUSE_ADSET -> pauseAdSet(command);
            case SET_ADSET_DAILY_BUDGET, INCREASE_ADSET_DAILY_BUDGET, CUT_ADSET_DAILY_BUDGET -> setAdSetDailyBudget(command);
            case CLONE_WINNER_TO_COUNTRY -> cloneWinnerToCountries(command);
            case ROTATE_CREATIVE -> rotateCreative(command);
            case PAUSE_AD -> pauseAd(command);
        };
    }

    private MetaAdManagementResult createCampaign(MetaAdsCommand command) {
        MetaAdManagementResult readiness = ensureWriteReady();
        if (readiness != null) {
            return readiness;
        }

        Campaign.EnumObjective objective = command.preset() != null
                ? command.preset().metaObjective()
                : dev.aidropshipping.metaadsexchange.automation.domain.CampaignPreset.TRAFFIC.metaObjective();
        String campaignName = hasText(command.campaignName())
                ? command.campaignName()
                : "Sandbox " + objective + " Campaign " + Instant.now();

        try {
            MetaAccountEntity account = account(command);
            AdAccount adAccount = contextFactory.adAccountFor(account);
            Campaign campaign = rateLimiter.call(account, "automation.campaign.create", () -> adAccount.createCampaign()
                    .setName(campaignName)
                    .setObjective(objective)
                    .setIsAdsetBudgetSharingEnabled(false)
                    .setStatus(TEST_CAMPAIGN_STATUS)
                    .setSpecialAdCategories(List.<Campaign.EnumSpecialAdCategories>of())
                    .execute());
            return MetaAdManagementResult.completed("Campaign created", campaign.getId());
        } catch (APIException | IllegalArgumentException exception) {
            return MetaAdManagementResult.failed(exception.getMessage());
        }
    }

    private MetaAdManagementResult pauseAdSet(MetaAdsCommand command) {
        if (!hasText(command.adSetId())) {
            return MetaAdManagementResult.failed("Missing adSetId");
        }
        MetaAdManagementResult readiness = ensureWriteReady();
        if (readiness != null) {
            return readiness;
        }

        try {
            campaignManagementService.updateAdSet(
                    command.metaAccountId(),
                    command.ownerUserId(),
                    command.adSetId(),
                    new MetaAdSetManagementUpdateRequest(null, AdSet.EnumStatus.VALUE_PAUSED.toString(), null, null)
            );
            return MetaAdManagementResult.completed("Ad set paused", command.adSetId());
        } catch (APIException | IllegalArgumentException exception) {
            return MetaAdManagementResult.failed(exception.getMessage());
        }
    }

    private MetaAdManagementResult setAdSetDailyBudget(MetaAdsCommand command) {
        if (!hasText(command.adSetId())) {
            return MetaAdManagementResult.failed("Missing adSetId");
        }
        if (command.dailyBudget() == null || command.dailyBudget() <= 0) {
            return MetaAdManagementResult.failed("dailyBudget must be greater than zero");
        }
        MetaAdManagementResult readiness = ensureWriteReady();
        if (readiness != null) {
            return readiness;
        }

        try {
            var current = campaignManagementService.getAdSet(command.metaAccountId(), command.ownerUserId(), command.adSetId());
            if (current == null || !command.adSetId().equals(current.id())
                    || (hasText(command.sourceCampaignId()) && !command.sourceCampaignId().equals(current.campaignId())))
                return MetaAdManagementResult.rejected("Current Meta ad set does not match the recommendation target");
            long currentBudget;
            try { currentBudget = Long.parseLong(current.dailyBudget()); }
            catch (NumberFormatException exception) { return MetaAdManagementResult.rejected("Current Meta daily budget is unavailable"); }
            if (currentBudget <= 0 || (current.lifetimeBudget() != null && !current.lifetimeBudget().equals("0")))
                return MetaAdManagementResult.rejected("This ad set does not use a positive daily budget");
            if (command.expectedDailyBudget() != null && command.expectedDailyBudget() != currentBudget)
                return MetaAdManagementResult.rejected("Meta daily budget changed after approval; evaluate again");
            if (command.dailyBudget() == currentBudget)
                return MetaAdManagementResult.duplicate("Daily budget already equals the requested value", command.adSetId());
            if (command.type() == MetaAdsCommandType.CUT_ADSET_DAILY_BUDGET && command.dailyBudget() > currentBudget)
                return MetaAdManagementResult.rejected("Budget cut would increase the current Meta budget; evaluate again");
            if (command.type() == MetaAdsCommandType.INCREASE_ADSET_DAILY_BUDGET && command.dailyBudget() < currentBudget)
                return MetaAdManagementResult.rejected("Budget increase would cut the current Meta budget; evaluate again");
            campaignManagementService.updateAdSet(
                    command.metaAccountId(),
                    command.ownerUserId(),
                    command.adSetId(),
                    new MetaAdSetManagementUpdateRequest(null, null, command.dailyBudget(), null)
            );
            return MetaAdManagementResult.completed("Ad set daily budget updated", command.adSetId());
        } catch (APIException | IllegalArgumentException exception) {
            return MetaAdManagementResult.failed(exception.getMessage());
        }
    }

    private MetaAdManagementResult pauseAd(MetaAdsCommand command) {
        if (!hasText(command.adId())) {
            return MetaAdManagementResult.failed("Missing adId");
        }
        MetaAdManagementResult readiness = ensureWriteReady();
        if (readiness != null) {
            return readiness;
        }

        try {
            campaignManagementService.updateAd(
                    command.metaAccountId(),
                    command.ownerUserId(),
                    command.adId(),
                    new MetaAdManagementUpdateRequest(null, Ad.EnumStatus.VALUE_PAUSED.toString(), null, null, null, null, null)
            );
            return MetaAdManagementResult.completed("Ad paused", command.adId());
        } catch (APIException exception) {
            return MetaAdManagementResult.failed(exception.getMessage());
        }
    }

    private MetaAdManagementResult rotateCreative(MetaAdsCommand command) {
        if (!hasText(command.adId())) {
            return MetaAdManagementResult.failed("Missing adId");
        }
        if (!hasText(command.creativeId())) {
            return MetaAdManagementResult.failed("Missing creativeId");
        }
        MetaAdManagementResult readiness = ensureWriteReady();
        if (readiness != null) {
            return readiness;
        }

        try {
            var current = campaignManagementService.getAd(command.metaAccountId(), command.ownerUserId(), command.adId());
            if (current == null || !command.adId().equals(current.id())
                    || (hasText(command.sourceCampaignId()) && !command.sourceCampaignId().equals(current.campaignId()))
                    || (hasText(command.adSetId()) && !command.adSetId().equals(current.adSetId())))
                return MetaAdManagementResult.rejected("Current Meta ad does not match the recommendation target");
            MetaAccountEntity account = account(command);
            rateLimiter.call(account, "automation.ad.rotate-creative", () ->
                    new Ad(command.adId(), contextFactory.apiContextFor(account))
                            .update()
                            .setCreative("{\"creative_id\":\"" + escape(command.creativeId()) + "\"}")
                            .execute());
            return MetaAdManagementResult.completed("Ad creative rotated", command.adId());
        } catch (APIException exception) {
            return MetaAdManagementResult.failed(exception.getMessage());
        }
    }

    private MetaAdManagementResult cloneWinnerToCountries(MetaAdsCommand command) {
        if (command.countryCodes() == null || command.countryCodes().isEmpty()) {
            return MetaAdManagementResult.failed("Missing countryCodes");
        }
        if (!hasText(command.sourceCampaignId()) && !hasText(command.creativeId())) {
            return MetaAdManagementResult.failed("Missing creativeId");
        }
        MetaAdManagementResult readiness = ensureWriteReady();
        if (readiness != null) {
            return readiness;
        }

        String campaignName = hasText(command.campaignName())
                ? command.campaignName()
                : "Country expansion " + command.idempotencyKey();
        Long dailyBudget = command.dailyBudget() != null && command.dailyBudget() > 0 ? command.dailyBudget() : 5000L;
        CampaignPreset preset = command.preset() != null ? command.preset() : CampaignPreset.SALES;
        List<String> normalizedCountries;
        try {
            normalizedCountries = command.countryCodes().stream()
                    .map(MetaManagementWriteValidator::countryCode)
                    .distinct()
                    .toList();
        } catch (IllegalArgumentException exception) {
            return MetaAdManagementResult.failed(exception.getMessage());
        }

        List<String> knownCampaigns = new ArrayList<>();
        try {
            MetaAccountEntity account = account(command);
            if (hasText(command.sourceCampaignId())) {
                var source = campaignManagementService.getCampaign(command.metaAccountId(), command.ownerUserId(), command.sourceCampaignId());
                if (source == null || !command.sourceCampaignId().equals(source.id()))
                    return MetaAdManagementResult.rejected("Current Meta campaign does not match the expansion source");
                return countryCopyService.copy(command, account, normalizedCountries);
            }
            MetaLaunchAdSetDefaults.validateSalesPromotedObject(account, preset, false);
            AdAccount adAccount = contextFactory.adAccountFor(account);
            String campaignId = journal.perform(command,"create:campaign","CAMPAIGN_CREATE",null,null,
                    Map.of("name",campaignName,"objective",preset.metaObjective().toString(),"status","PAUSED"),
                    () -> countryWrite(() -> rateLimiter.callWithLocalWait(account,"automation.country-expansion.campaign.create",() ->
                            adAccount.createCampaign().setName(campaignName).setObjective(preset.metaObjective())
                                    .setIsAdsetBudgetSharingEnabled(false).setStatus(TEST_CAMPAIGN_STATUS)
                                    .setSpecialAdCategories(List.<Campaign.EnumSpecialAdCategories>of()).execute().getId())));
            knownCampaigns.add(campaignId);
            for (String country : normalizedCountries) {
                var createAdSet = adAccount.createAdSet().setName(campaignName+" "+country).setCampaignId(campaignId)
                        .setDailyBudget(dailyBudget).setBillingEvent(MetaLaunchAdSetDefaults.billingEvent(null))
                        .setOptimizationGoal(MetaLaunchAdSetDefaults.optimizationGoal(null,preset))
                        .setTargeting("{\"geo_locations\":{\"countries\":[\""+escape(country)+"\"]}}");
                String promotedObject = MetaLaunchAdSetDefaults.promotedObject(null,account,preset);
                if(hasText(promotedObject))createAdSet.setPromotedObject(promotedObject);
                Map<String,Object> setRequest = new LinkedHashMap<>();
                setRequest.put("campaignId",campaignId);setRequest.put("country",country);setRequest.put("dailyBudget",dailyBudget);
                setRequest.put("preset",preset.name());setRequest.put("promotedObject",promotedObject);setRequest.put("status","PAUSED");
                String adSetId = journal.perform(command,"create:set:"+country,"ADSET_CREATE",country,null,setRequest,
                        () -> countryWrite(() -> rateLimiter.callWithLocalWait(account,"automation.country-expansion.adset.create",() ->
                                createAdSet.setStatus(AdSet.EnumStatus.VALUE_PAUSED).execute().getId())));
                journal.perform(command,"create:ad:"+country,"AD_CREATE",country,null,
                        Map.of("adSetId",adSetId,"creativeId",command.creativeId(),"status","PAUSED"),
                        () -> countryWrite(() -> rateLimiter.callWithLocalWait(account,"automation.country-expansion.ad.create",() ->
                                adAccount.createAd().setName(campaignName+" "+country+" ad").setAdsetId(adSetId)
                                        .setCreative("{\"creative_id\":\""+escape(command.creativeId())+"\"}")
                                        .setStatus(Ad.EnumStatus.VALUE_PAUSED).execute().getId())));
            }
            return MetaAdManagementResult.completed("Winner cloned to countries",campaignId);
        } catch (APIException | RuntimeException exception) {
            return MetaAdManagementResult.failed(exception instanceof IllegalArgumentException ? exception.getMessage() : "Country expansion has no confirmed complete outcome",
                    knownCampaigns.isEmpty()?null:String.join(",",knownCampaigns));
        }
    }

    private static String countryWrite(MetaApiCall<String> action) {
        try { return action.execute(); }
        catch (APIException exception) { throw new IllegalStateException("Meta did not confirm a country expansion write"); }
    }

    private static String text(JsonNode node) {
        return node != null && !node.isNull() ? node.asText() : null;
    }

    private MetaAdManagementResult ensureWriteReady() {
        if (!properties.writeEnabled()) {
            return MetaAdManagementResult.writeDisabled();
        }
        return null;
    }

    private MetaAccountEntity account(MetaAdsCommand command) {
        return accountService.getForRemoteCall(command.metaAccountId(), command.ownerUserId());
    }

    private static boolean hasText(String value) {
        return value != null && !value.isBlank();
    }

    private static String requireText(String value, String fieldName) {
        if (!hasText(value)) {
            throw new IllegalArgumentException(fieldName + " is required");
        }
        return value;
    }

    private static String escape(String value) {
        return value == null ? "" : value.replace("\\", "\\\\").replace("\"", "\\\"");
    }
}
