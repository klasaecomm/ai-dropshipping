package dev.aidropshipping.metaadsexchange.automation.domain;

import org.junit.jupiter.api.Test;

import java.util.Arrays;

import static org.assertj.core.api.Assertions.assertThat;

class CampaignPresetMetaContractTests {

    @Test
    void campaignPresetsMapToMetaOutcomeObjectives() {
        assertThat(Arrays.stream(CampaignPreset.values()))
                .allSatisfy(preset -> assertThat(preset.metaObjective().toString()).contains("OUTCOME_"));
    }

    @Test
    void includesPresetsNeededByLauncherAndScalingFlows() {
        assertThat(CampaignPreset.values())
                .contains(
                        CampaignPreset.SALES,
                        CampaignPreset.TRAFFIC,
                        CampaignPreset.LEADS,
                        CampaignPreset.ENGAGEMENT,
                        CampaignPreset.AWARENESS
                );
    }
}
