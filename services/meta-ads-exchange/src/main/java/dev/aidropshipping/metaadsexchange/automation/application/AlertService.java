package dev.aidropshipping.metaadsexchange.automation.application;

import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.web.client.RestClient;
import dev.aidropshipping.metaadsexchange.automation.persistence.AlertChannel;
import dev.aidropshipping.metaadsexchange.automation.persistence.AlertDeliveryEntity;
import dev.aidropshipping.metaadsexchange.automation.persistence.AlertDeliveryRepository;
import dev.aidropshipping.metaadsexchange.automation.persistence.AlertDeliveryStatus;
import dev.aidropshipping.metaadsexchange.automation.persistence.AutomationActionExecutionEntity;
import dev.aidropshipping.metaadsexchange.automation.persistence.AutomationRecommendationEntity;
import dev.aidropshipping.metaadsexchange.automation.persistence.AutomationSeverity;
import dev.aidropshipping.metaadsexchange.config.alerts.AppAlertsProperties;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAccountEntity;

import java.util.Map;
import java.util.UUID;

@Service
@RequiredArgsConstructor
public class AlertService {

    private final AppAlertsProperties properties;
    private final AlertDeliveryRepository repository;

    public void recommendationCreated(AutomationRecommendationEntity recommendation) {
        if (recommendation.getSeverity() == AutomationSeverity.HIGH || recommendation.getSeverity() == AutomationSeverity.CRITICAL) {
            send(
                    recommendation.getOwnerUserId(),
                    recommendation.getMetaAccountId(),
                    recommendation.getId(),
                    null,
                    "RECOMMENDATION_CREATED",
                    recommendation.getSeverity() + " " + recommendation.getAction() + ": " + recommendation.getReason()
            );
        }
    }

    public void recommendationApproved(AutomationRecommendationEntity recommendation, AutomationActionExecutionEntity execution) {
        send(
                recommendation.getOwnerUserId(),
                recommendation.getMetaAccountId(),
                recommendation.getId(),
                execution.getId(),
                "RECOMMENDATION_APPROVED",
                "Approved " + recommendation.getAction() + " recommendation " + recommendation.getId()
        );
    }

    public void executionFailed(AutomationRecommendationEntity recommendation, AutomationActionExecutionEntity execution) {
        send(
                recommendation.getOwnerUserId(),
                recommendation.getMetaAccountId(),
                recommendation.getId(),
                execution.getId(),
                "ACTION_EXECUTION_FAILED",
                "Execution failed for " + recommendation.getAction() + ": " + execution.getLastError()
        );
    }

    public void accountHealthFailed(MetaAccountEntity account) {
        send(
                account.getOwnerUserId(),
                account.getId(),
                null,
                null,
                "META_ACCOUNT_HEALTH_FAILED",
                "Meta account health failed for " + account.getName() + ": " + account.getLastError()
        );
    }

    private void send(String ownerUserId, UUID accountId, UUID recommendationId, UUID executionId, String eventType, String message) {
        sendSlack(ownerUserId, accountId, recommendationId, executionId, eventType, message);
        sendTelegram(ownerUserId, accountId, recommendationId, executionId, eventType, message);
    }

    private void sendSlack(String ownerUserId, UUID accountId, UUID recommendationId, UUID executionId, String eventType, String message) {
        AppAlertsProperties.Slack slack = properties.slack();
        if (slack == null || !slack.enabled() || !hasText(slack.webhookUrl())) {
            save(ownerUserId, accountId, recommendationId, executionId, AlertChannel.SLACK, AlertDeliveryStatus.SKIPPED, eventType, message, "Slack webhook is not configured");
            return;
        }
        try {
            RestClient.create().post()
                    .uri(slack.webhookUrl())
                    .body(Map.of("text", message))
                    .retrieve()
                    .toBodilessEntity();
            save(ownerUserId, accountId, recommendationId, executionId, AlertChannel.SLACK, AlertDeliveryStatus.SENT, eventType, message, null);
        } catch (RuntimeException exception) {
            save(ownerUserId, accountId, recommendationId, executionId, AlertChannel.SLACK, AlertDeliveryStatus.FAILED, eventType, message, exception.getMessage());
        }
    }

    private void sendTelegram(String ownerUserId, UUID accountId, UUID recommendationId, UUID executionId, String eventType, String message) {
        AppAlertsProperties.Telegram telegram = properties.telegram();
        if (telegram == null || !telegram.enabled() || !hasText(telegram.botToken()) || !hasText(telegram.chatId())) {
            save(ownerUserId, accountId, recommendationId, executionId, AlertChannel.TELEGRAM, AlertDeliveryStatus.SKIPPED, eventType, message, "Telegram is not configured");
            return;
        }
        try {
            RestClient.create().post()
                    .uri("https://api.telegram.org/bot" + telegram.botToken() + "/sendMessage")
                    .body(Map.of("chat_id", telegram.chatId(), "text", message))
                    .retrieve()
                    .toBodilessEntity();
            save(ownerUserId, accountId, recommendationId, executionId, AlertChannel.TELEGRAM, AlertDeliveryStatus.SENT, eventType, message, null);
        } catch (RuntimeException exception) {
            save(ownerUserId, accountId, recommendationId, executionId, AlertChannel.TELEGRAM, AlertDeliveryStatus.FAILED, eventType, message, exception.getMessage());
        }
    }

    private void save(String ownerUserId, UUID accountId, UUID recommendationId, UUID executionId,
                      AlertChannel channel, AlertDeliveryStatus status, String eventType, String message, String error) {
        repository.save(AlertDeliveryEntity.create(
                ownerUserId,
                accountId,
                recommendationId,
                executionId,
                channel,
                status,
                eventType,
                message,
                error
        ));
    }

    private static boolean hasText(String value) {
        return value != null && !value.isBlank();
    }
}
