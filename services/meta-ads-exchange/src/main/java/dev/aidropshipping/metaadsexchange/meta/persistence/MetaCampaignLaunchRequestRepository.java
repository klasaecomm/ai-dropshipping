package dev.aidropshipping.metaadsexchange.meta.persistence;

import org.springframework.data.jpa.repository.JpaRepository;

import java.util.Optional;
import java.util.Collection;
import java.util.List;
import java.util.UUID;

public interface MetaCampaignLaunchRequestRepository extends JpaRepository<MetaCampaignLaunchRequestEntity, UUID> {

    List<MetaCampaignLaunchRequestEntity> findAllByOwnerUserIdAndMetaCampaignIdIn(
            String ownerUserId, Collection<String> metaCampaignIds);

    Optional<MetaCampaignLaunchRequestEntity> findByIdAndOwnerUserId(UUID id, String ownerUserId);

    Optional<MetaCampaignLaunchRequestEntity> findFirstByMetaCampaignId(String metaCampaignId);
}
