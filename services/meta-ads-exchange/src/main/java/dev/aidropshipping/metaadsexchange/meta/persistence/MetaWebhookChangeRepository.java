package dev.aidropshipping.metaadsexchange.meta.persistence;

import org.springframework.data.jpa.repository.JpaRepository;

import java.util.UUID;

public interface MetaWebhookChangeRepository extends JpaRepository<MetaWebhookChangeEntity, UUID> {

    boolean existsByWebhookEventIdAndEntryIdAndChangeFieldAndChangePayloadSha256(
            UUID webhookEventId,
            String entryId,
            String changeField,
            String changePayloadSha256
    );
}
