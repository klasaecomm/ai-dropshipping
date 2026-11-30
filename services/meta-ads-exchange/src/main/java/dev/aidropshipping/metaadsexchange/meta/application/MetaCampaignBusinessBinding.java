package dev.aidropshipping.metaadsexchange.meta.application;

/** Persisted business identifiers; a campaign name is never evidence of ownership. */
public record MetaCampaignBusinessBinding(Status status, String productId, String brandId) {
    public enum Status { VERIFIED, UNMAPPED, CONFLICT }
    public static MetaCampaignBusinessBinding unmapped() {
        return new MetaCampaignBusinessBinding(Status.UNMAPPED, null, null);
    }
}
