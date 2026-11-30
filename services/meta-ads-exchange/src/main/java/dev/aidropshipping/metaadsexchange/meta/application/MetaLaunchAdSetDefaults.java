package dev.aidropshipping.metaadsexchange.meta.application;

import com.fasterxml.jackson.databind.ObjectMapper;
import dev.aidropshipping.metaadsexchange.automation.domain.CampaignPreset;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAccountEntity;
import dev.aidropshipping.metaadsexchange.web.dto.MetaPlacementRequest;

final class MetaLaunchAdSetDefaults {

    private static final String DEFAULT_TARGETING_JSON = "{\"geo_locations\":{\"countries\":[\"PL\"]}}";

    private MetaLaunchAdSetDefaults() {
    }

    static String targeting(String targetingJson) {
        return hasText(targetingJson) ? targetingJson : DEFAULT_TARGETING_JSON;
    }

    static String targeting(String targetingJson, MetaPlacementRequest placement, ObjectMapper objectMapper) {
        String targeting = MetaPlacementSpecFactory.targeting(targetingJson, placement, objectMapper);
        return hasText(targeting) ? targeting : DEFAULT_TARGETING_JSON;
    }

    static String billingEvent(String billingEvent) {
        return hasText(billingEvent) ? billingEvent : "IMPRESSIONS";
    }

    static String optimizationGoal(String optimizationGoal, CampaignPreset preset) {
        if (hasText(optimizationGoal)) {
            return optimizationGoal;
        }
        if (preset == CampaignPreset.SALES) {
            return "OFFSITE_CONVERSIONS";
        }
        return "LINK_CLICKS";
    }

    static String promotedObject(String promotedObjectJson, MetaAccountEntity account, CampaignPreset preset) {
        return promotedObject(promotedObjectJson, account, preset, null);
    }

    static String promotedObject(String promotedObjectJson, MetaAccountEntity account, CampaignPreset preset, String productSetId) {
        if (hasText(promotedObjectJson)) {
            return promotedObjectJson;
        }
        if (hasText(productSetId)) {
            return "{\"product_set_id\":\"" + escape(productSetId) + "\"}";
        }
        if (preset == CampaignPreset.SALES && hasText(account.getPixelId())) {
            return "{\"pixel_id\":\"" + escape(account.getPixelId()) + "\",\"custom_event_type\":\"PURCHASE\"}";
        }
        return null;
    }

    static void validateSalesPromotedObject(MetaAccountEntity account, CampaignPreset preset, boolean hasExplicitPromotedObject) {
        validateSalesPromotedObject(account, preset, hasExplicitPromotedObject, null);
    }

    static void validateSalesPromotedObject(
            MetaAccountEntity account,
            CampaignPreset preset,
            boolean hasExplicitPromotedObject,
            String productSetId
    ) {
        if (preset == CampaignPreset.SALES && !hasExplicitPromotedObject && !hasText(productSetId) && !hasText(account.getPixelId())) {
            throw new IllegalArgumentException("pixelId or adSet.promotedObjectJson is required for SALES launches");
        }
    }

    private static boolean hasText(String value) {
        return value != null && !value.isBlank();
    }

    private static String escape(String value) {
        return value == null ? "" : value.replace("\\", "\\\\").replace("\"", "\\\"");
    }
}
