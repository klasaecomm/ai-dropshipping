package dev.aidropshipping.metaadsexchange.web.dto;

import java.util.List;
import java.util.UUID;

public record AutomationApproveRequest(
        String idempotencyKey,
        Long dailyBudget,
        List<String> countryCodes,
        String campaignName,
        String creativeId,
        UUID assetId
) {
}
