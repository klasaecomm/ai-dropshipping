package dev.aidropshipping.metaadsexchange.meta.application;

public record MetaManagedCampaignSummary(
        String id,
        String name,
        String objective,
        String status,
        String effectiveStatus,
        String dailyBudget,
        String lifetimeBudget,
        String spendCap,
        String createdTime,
        String updatedTime,
        MetaCampaignBusinessBinding businessBinding
) {
    public MetaManagedCampaignSummary(String id, String name, String objective, String status,
            String effectiveStatus, String dailyBudget, String lifetimeBudget, String spendCap,
            String createdTime, String updatedTime) {
        this(id, name, objective, status, effectiveStatus, dailyBudget, lifetimeBudget, spendCap,
                createdTime, updatedTime, MetaCampaignBusinessBinding.unmapped());
    }
    public MetaManagedCampaignSummary withBusinessBinding(MetaCampaignBusinessBinding binding) {
        return new MetaManagedCampaignSummary(id, name, objective, status, effectiveStatus, dailyBudget,
                lifetimeBudget, spendCap, createdTime, updatedTime, binding);
    }
}
