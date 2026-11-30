package dev.aidropshipping.metaadsexchange.meta.application;

import java.util.UUID;

public class MetaCampaignLaunchRequestNotFoundException extends RuntimeException {

    public MetaCampaignLaunchRequestNotFoundException(UUID requestId) {
        super("Meta campaign launch request not found: " + requestId);
    }
}
