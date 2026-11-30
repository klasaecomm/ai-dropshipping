package dev.aidropshipping.metaadsexchange.meta.application;

import org.junit.jupiter.api.Test;
import com.fasterxml.jackson.databind.ObjectMapper;
import dev.aidropshipping.metaadsexchange.automation.domain.CampaignPreset;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAccountEntity;
import dev.aidropshipping.metaadsexchange.web.dto.MetaPlacementRequest;

import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class MetaLaunchAdSetDefaultsTests {

    @Test
    void salesLaunchDefaultsToOffsiteConversionsAndPurchasePromotedObject() {
        MetaAccountEntity account = account("pixel-123");

        assertThat(MetaLaunchAdSetDefaults.optimizationGoal(null, CampaignPreset.SALES))
                .isEqualTo("OFFSITE_CONVERSIONS");
        assertThat(MetaLaunchAdSetDefaults.promotedObject(null, account, CampaignPreset.SALES))
                .isEqualTo("{\"pixel_id\":\"pixel-123\",\"custom_event_type\":\"PURCHASE\"}");
    }

    @Test
    void trafficLaunchDefaultsToLinkClicksWithoutPixelPromotedObject() {
        MetaAccountEntity account = account("pixel-123");

        assertThat(MetaLaunchAdSetDefaults.optimizationGoal(null, CampaignPreset.TRAFFIC))
                .isEqualTo("LINK_CLICKS");
        assertThat(MetaLaunchAdSetDefaults.promotedObject(null, account, CampaignPreset.TRAFFIC))
                .isNull();
    }

    @Test
    void productSetWinsOverPixelForCatalogAdSetPromotedObject() {
        MetaAccountEntity account = account("pixel-123");

        assertThat(MetaLaunchAdSetDefaults.promotedObject(null, account, CampaignPreset.SALES, "product-set-123"))
                .isEqualTo("{\"product_set_id\":\"product-set-123\"}");
        MetaLaunchAdSetDefaults.validateSalesPromotedObject(account, CampaignPreset.SALES, false, "product-set-123");
    }

    @Test
    void mergesPlacementConfigIntoTargetingJson() {
        String targeting = MetaLaunchAdSetDefaults.targeting(
                "{\"geo_locations\":{\"countries\":[\"PL\"]}}",
                new MetaPlacementRequest(
                        List.of("instagram"),
                        null,
                        List.of("REELS", "STORY"),
                        null,
                        null
                ),
                new ObjectMapper().findAndRegisterModules()
        );

        assertThat(targeting)
                .contains("\"publisher_platforms\":[\"instagram\"]")
                .contains("\"instagram_positions\":[\"reels\",\"story\"]")
                .contains("\"geo_locations\"");
    }

    @Test
    void explicitAdSetValuesWinOverPresetDefaults() {
        MetaAccountEntity account = account("pixel-123");
        String promotedObject = "{\"pixel_id\":\"custom-pixel\",\"custom_event_type\":\"LEAD\"}";

        assertThat(MetaLaunchAdSetDefaults.optimizationGoal("LANDING_PAGE_VIEWS", CampaignPreset.SALES))
                .isEqualTo("LANDING_PAGE_VIEWS");
        assertThat(MetaLaunchAdSetDefaults.promotedObject(promotedObject, account, CampaignPreset.SALES))
                .isEqualTo(promotedObject);
    }

    @Test
    void salesLaunchRequiresPixelOrExplicitPromotedObjectBeforeCallingMeta() {
        MetaAccountEntity account = account(null);

        assertThatThrownBy(() -> MetaLaunchAdSetDefaults.validateSalesPromotedObject(
                account,
                CampaignPreset.SALES,
                false
        ))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("pixelId or adSet.promotedObjectJson is required");
    }

    private static MetaAccountEntity account(String pixelId) {
        return MetaAccountEntity.create(MetaAccountEntity.MetaAccountCreation.builder()
                .ownerUserId("user-1")
                .name("Sandbox")
                .metaAccountId("act_123")
                .pixelId(pixelId)
                .encryptedAccessToken("encrypted-token")
                .build());
    }
}
