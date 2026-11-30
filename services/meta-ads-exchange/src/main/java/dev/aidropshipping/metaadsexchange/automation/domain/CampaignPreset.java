package dev.aidropshipping.metaadsexchange.automation.domain;

import com.facebook.ads.sdk.Campaign;

public enum CampaignPreset {
    TRAFFIC(Campaign.EnumObjective.VALUE_OUTCOME_TRAFFIC),
    SALES(Campaign.EnumObjective.VALUE_OUTCOME_SALES),
    LEADS(Campaign.EnumObjective.VALUE_OUTCOME_LEADS),
    ENGAGEMENT(Campaign.EnumObjective.VALUE_OUTCOME_ENGAGEMENT),
    AWARENESS(Campaign.EnumObjective.VALUE_OUTCOME_AWARENESS);

    private final Campaign.EnumObjective metaObjective;

    CampaignPreset(Campaign.EnumObjective metaObjective) {
        this.metaObjective = metaObjective;
    }

    public Campaign.EnumObjective metaObjective() {
        return metaObjective;
    }
}
