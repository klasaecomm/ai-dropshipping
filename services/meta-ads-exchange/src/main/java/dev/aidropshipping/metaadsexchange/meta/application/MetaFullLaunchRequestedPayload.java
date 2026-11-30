package dev.aidropshipping.metaadsexchange.meta.application;

import java.util.UUID;

public record MetaFullLaunchRequestedPayload(
        UUID requestId,
        String ownerUserId,
        UUID metaAccountId
) {
}
