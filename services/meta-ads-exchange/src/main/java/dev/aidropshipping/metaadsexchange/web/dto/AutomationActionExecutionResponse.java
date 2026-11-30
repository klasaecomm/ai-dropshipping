package dev.aidropshipping.metaadsexchange.web.dto;

import dev.aidropshipping.metaadsexchange.automation.domain.RuleAction;

import java.time.Instant;
import java.util.UUID;

public record AutomationActionExecutionResponse(
        UUID id,
        UUID recommendationId,
        UUID metaAccountId,
        RuleAction action,
        String status,
        String idempotencyKey,
        String targetId,
        String lastError,
        Instant createdAt,
        Instant updatedAt
) {
}
