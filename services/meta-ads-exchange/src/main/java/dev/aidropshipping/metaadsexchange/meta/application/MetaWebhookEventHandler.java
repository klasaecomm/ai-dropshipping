package dev.aidropshipping.metaadsexchange.meta.application;

import dev.aidropshipping.metaadsexchange.meta.persistence.MetaWebhookEventEntity;

public interface MetaWebhookEventHandler {

    boolean supports(MetaWebhookEventEntity event);

    void handle(MetaWebhookEventEntity event);
}
