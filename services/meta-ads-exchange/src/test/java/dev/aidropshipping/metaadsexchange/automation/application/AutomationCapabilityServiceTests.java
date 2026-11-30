package dev.aidropshipping.metaadsexchange.automation.application;

import org.junit.jupiter.api.Test;
import dev.aidropshipping.metaadsexchange.automation.domain.ModuleCapability;

import java.util.Map;
import java.util.stream.Collectors;

import static org.assertj.core.api.Assertions.assertThat;

class AutomationCapabilityServiceTests {

    private final AutomationCapabilityService service = new AutomationCapabilityService();

    @Test
    void exposesEveryCommandCenterModuleRequiredByTheMetaAdsPanelSpec() {
        Map<String, ModuleCapability> capabilities = service.listCapabilities().stream()
                .collect(Collectors.toMap(ModuleCapability::module, capability -> capability));

        assertThat(capabilities.keySet()).containsExactlyInAnyOrder(
                "Campaign launcher",
                "Creative uploader",
                "Budget rules",
                "Kill rules",
                "Scaling rules",
                "Country expansion",
                "Creative fatigue detector",
                "Alert system",
                "Spend guard",
                "Attribution dashboard",
                "Cohort tracking",
                "Refund-adjusted ROAS"
        );
        assertThat(capabilities.values())
                .allSatisfy(capability -> assertThat(capability.status()).isEqualTo(ModuleCapability.Status.AVAILABLE));
    }

    @Test
    void capabilitiesDocumentTheMetaMarketingApiObjectBoundaries() {
        Map<String, ModuleCapability> capabilities = service.listCapabilities().stream()
                .collect(Collectors.toMap(ModuleCapability::module, capability -> capability));

        assertThat(capabilities.get("Campaign launcher").notes()).contains("/launch/full");
        assertThat(capabilities.get("Creative uploader").notes()).contains("/assets/images/upload-from-storage");
        assertThat(capabilities.get("Creative fatigue detector").function()).contains("CTR", "ROAS");
        assertThat(capabilities.get("Attribution dashboard").function()).contains("MER", "ROAS", "CPA", "AOV", "CVR");
        assertThat(capabilities.get("Scaling rules").function()).contains("order quality");
    }
}
