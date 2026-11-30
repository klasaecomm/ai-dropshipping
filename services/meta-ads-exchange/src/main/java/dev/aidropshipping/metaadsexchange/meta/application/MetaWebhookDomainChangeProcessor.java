package dev.aidropshipping.metaadsexchange.meta.application;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAdRepository;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAdSetRepository;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaCampaignRepository;

import java.time.Clock;
import java.util.List;
import java.util.Locale;

@Service
@RequiredArgsConstructor
class MetaWebhookDomainChangeProcessor {

    private final MetaCampaignRepository campaignRepository;
    private final MetaAdSetRepository adSetRepository;
    private final MetaAdRepository adRepository;
    private final ObjectMapper objectMapper;
    private final Clock clock;

    boolean apply(String adAccountEntryId, String field, String payload) {
        try {
            JsonNode value = objectMapper.readTree(payload);
            return switch (normalizedField(field)) {
                case "campaigns", "campaign" -> applyCampaignChange(adAccountEntryId, value);
                case "adsets", "ad_sets", "adset", "ad_set" -> applyAdSetChange(adAccountEntryId, value);
                case "ads", "ad" -> applyAdChange(adAccountEntryId, value);
                default -> false;
            };
        } catch (Exception _) {
            return false;
        }
    }

    private boolean applyCampaignChange(String entryId, JsonNode value) {
        String campaignId = firstText(value, "campaign_id", "campaignId", "id");
        if (!hasText(campaignId)) {
            return false;
        }
        return accountIds(entryId).stream()
                .map(adAccountId -> campaignRepository.findByAdAccountIdAndMetaCampaignId(adAccountId, campaignId))
                .filter(java.util.Optional::isPresent)
                .map(java.util.Optional::get)
                .findFirst()
                .map(campaign -> {
                    campaign.applyWebhookChange(
                            firstText(value, "name"),
                            firstText(value, "status"),
                            firstText(value, "effective_status", "effectiveStatus"),
                            clock.instant()
                    );
                    campaignRepository.save(campaign);
                    return true;
                })
                .orElse(false);
    }

    private boolean applyAdSetChange(String entryId, JsonNode value) {
        String adSetId = firstText(value, "adset_id", "ad_set_id", "adSetId", "id");
        if (!hasText(adSetId)) {
            return false;
        }
        return accountIds(entryId).stream()
                .map(adAccountId -> adSetRepository.findByAdAccountIdAndMetaAdSetId(adAccountId, adSetId))
                .filter(java.util.Optional::isPresent)
                .map(java.util.Optional::get)
                .findFirst()
                .map(adSet -> {
                    adSet.applyWebhookChange(
                            firstText(value, "name"),
                            firstText(value, "status"),
                            firstText(value, "effective_status", "effectiveStatus"),
                            firstLong(value, "daily_budget", "dailyBudget"),
                            firstLong(value, "lifetime_budget", "lifetimeBudget"),
                            clock.instant()
                    );
                    adSetRepository.save(adSet);
                    return true;
                })
                .orElse(false);
    }

    private boolean applyAdChange(String entryId, JsonNode value) {
        String adId = firstText(value, "ad_id", "adgroup_id", "adId", "id");
        if (!hasText(adId)) {
            return false;
        }
        return accountIds(entryId).stream()
                .map(adAccountId -> adRepository.findByAdAccountIdAndMetaAdId(adAccountId, adId))
                .filter(java.util.Optional::isPresent)
                .map(java.util.Optional::get)
                .findFirst()
                .map(ad -> {
                    ad.applyWebhookChange(
                            firstText(value, "name"),
                            firstText(value, "status"),
                            firstText(value, "effective_status", "effectiveStatus"),
                            firstText(value, "creative_id", "creativeId"),
                            clock.instant()
                    );
                    adRepository.save(ad);
                    return true;
                })
                .orElse(false);
    }

    private static List<String> accountIds(String entryId) {
        if (!hasText(entryId)) {
            return List.of();
        }
        String trimmed = entryId.trim();
        if (trimmed.startsWith("act_")) {
            return List.of(trimmed, trimmed.substring(4));
        }
        return List.of(trimmed, "act_" + trimmed);
    }

    private static String firstText(JsonNode node, String... fields) {
        for (String field : fields) {
            JsonNode value = node.path(field);
            if (!value.isMissingNode() && !value.isNull() && hasText(value.asText())) {
                return value.asText();
            }
        }
        return null;
    }

    private static Long firstLong(JsonNode node, String... fields) {
        String value = firstText(node, fields);
        if (!hasText(value)) {
            return null;
        }
        try {
            return Long.valueOf(value);
        } catch (NumberFormatException _) {
            return null;
        }
    }

    private static String normalizedField(String field) {
        return hasText(field) ? field.trim().toLowerCase(Locale.ROOT) : "";
    }

    private static boolean hasText(String value) {
        return value != null && !value.isBlank();
    }
}
