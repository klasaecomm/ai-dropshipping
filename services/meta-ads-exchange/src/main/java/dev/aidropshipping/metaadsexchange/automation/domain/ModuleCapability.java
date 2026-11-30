package dev.aidropshipping.metaadsexchange.automation.domain;

public record ModuleCapability(
        String module,
        String function,
        Status status,
        String notes
) {

    public enum Status {
        AVAILABLE,
        CONTRACT_READY,
        NEEDS_EXTERNAL_INTEGRATION
    }
}
