package dev.aidropshipping.metaadsexchange.web.dto;

import java.util.List;

public record MetaWebhookSubscriptionRequest(
        String object,
        String callbackUrl,
        List<String> fields,
        String verifyToken,
        Boolean includeValues
) {
}
