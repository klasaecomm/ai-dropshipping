package dev.aidropshipping.metaadsexchange.meta.application;

import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.stereotype.Component;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaWebhookEventEntity;

@Component
@Order(Ordered.LOWEST_PRECEDENCE)
class MetaWebhookAuditEventHandler implements MetaWebhookEventHandler {

    @Override
    public boolean supports(MetaWebhookEventEntity event) {
        return true;
    }

    @Override
    public void handle(MetaWebhookEventEntity event) {
        // Default sink: payload is already durably audited; domain-specific handlers can be added with higher precedence.
    }
}
