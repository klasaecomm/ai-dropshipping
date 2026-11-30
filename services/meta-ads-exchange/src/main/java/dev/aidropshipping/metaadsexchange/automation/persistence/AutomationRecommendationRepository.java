package dev.aidropshipping.metaadsexchange.automation.persistence;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Query;
import jakarta.persistence.LockModeType;

import java.util.List;
import java.util.Optional;
import java.util.UUID;

public interface AutomationRecommendationRepository extends JpaRepository<AutomationRecommendationEntity, UUID> {

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select recommendation from AutomationRecommendationEntity recommendation where recommendation.id=:id and recommendation.ownerUserId=:ownerUserId and recommendation.metaAccountId=:metaAccountId")
    Optional<AutomationRecommendationEntity> findForApproval(UUID id, String ownerUserId, UUID metaAccountId);

    List<AutomationRecommendationEntity> findAllByOwnerUserIdAndMetaAccountIdOrderByCreatedAtDesc(String ownerUserId, UUID metaAccountId);

    List<AutomationRecommendationEntity> findAllByOwnerUserIdAndMetaAccountIdAndStatusOrderByCreatedAtDesc(
            String ownerUserId,
            UUID metaAccountId,
            AutomationRecommendationStatus status
    );

    Optional<AutomationRecommendationEntity> findByIdAndOwnerUserIdAndMetaAccountId(UUID id, String ownerUserId, UUID metaAccountId);

    Optional<AutomationRecommendationEntity> findFirstByOwnerUserIdAndMetaAccountIdAndQualitySnapshotIdAndActionAndStatus(
            String ownerUserId,
            UUID metaAccountId,
            UUID qualitySnapshotId,
            dev.aidropshipping.metaadsexchange.automation.domain.RuleAction action,
            AutomationRecommendationStatus status
    );

    List<AutomationRecommendationEntity> findAllByOwnerUserIdAndMetaAccountIdAndMetaCampaignIdOrderByCreatedAtDesc(
            String ownerUserId,
            UUID metaAccountId,
            String metaCampaignId
    );
}
