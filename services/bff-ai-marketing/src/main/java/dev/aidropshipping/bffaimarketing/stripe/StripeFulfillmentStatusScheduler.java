package dev.aidropshipping.bffaimarketing.stripe;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

@Slf4j
@Component
@RequiredArgsConstructor
@ConditionalOnProperty(
        prefix = "app.stripe.fulfillment",
        name = "sync-enabled",
        havingValue = "true"
)
class StripeFulfillmentStatusScheduler {

    private final StripeWebhookService webhookService;

    @Scheduled(fixedDelayString = "${app.stripe.fulfillment.sync-delay:PT1M}")
    void refreshPendingAliExpressPayments() {
        int refreshed = webhookService.refreshPendingFulfillments();
        if (refreshed > 0) {
            log.info("stripe_flow stage=scheduler_refresh_completed refreshedCount={}", refreshed);
        }
    }
}
