package dev.aidropshipping.metaadsexchange.meta.application;

public record MetaAdsCommandExecutionDecision(
        boolean shouldExecute,
        MetaAdManagementResult previousResult
) {

    public static MetaAdsCommandExecutionDecision execute() {
        return new MetaAdsCommandExecutionDecision(true, null);
    }

    public static MetaAdsCommandExecutionDecision duplicate(MetaAdManagementResult previousResult) {
        return new MetaAdsCommandExecutionDecision(false, previousResult);
    }
}
