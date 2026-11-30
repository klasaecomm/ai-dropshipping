package dev.aidropshipping.metaadsexchange.meta.persistence;

import org.springframework.data.jpa.repository.JpaRepository;

import java.util.List;
import java.util.UUID;

public interface MetaWebhookSubscriptionRepository extends JpaRepository<MetaWebhookSubscriptionEntity, UUID> {

    List<MetaWebhookSubscriptionEntity> findAllByOwnerUserIdOrderByCreatedAtDesc(String ownerUserId);
}
