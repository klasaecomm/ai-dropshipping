package dev.aidropshipping.metaadsexchange.automation.persistence;

import org.springframework.data.jpa.repository.JpaRepository;

import java.util.List;
import java.util.Optional;
import java.util.UUID;

public interface AutomationPolicyRepository extends JpaRepository<AutomationPolicyEntity, UUID> {

    List<AutomationPolicyEntity> findAllByOwnerUserIdAndMetaAccountIdAndDeletedAtIsNullOrderByEnabledDescUpdatedAtDesc(
            String ownerUserId,
            UUID metaAccountId
    );

    List<AutomationPolicyEntity> findAllByOwnerUserIdAndMetaAccountIdAndEnabledTrueAndDeletedAtIsNullOrderByUpdatedAtDesc(
            String ownerUserId,
            UUID metaAccountId
    );

    Optional<AutomationPolicyEntity> findByIdAndOwnerUserIdAndMetaAccountIdAndDeletedAtIsNull(
            UUID id,
            String ownerUserId,
            UUID metaAccountId
    );

    Optional<AutomationPolicyEntity> findFirstByOwnerUserIdAndMetaAccountIdAndEnabledTrueAndDeletedAtIsNullOrderByUpdatedAtDesc(
            String ownerUserId,
            UUID metaAccountId
    );

    default Optional<AutomationPolicyEntity> findActiveForScope(
            String ownerUserId,
            UUID metaAccountId,
            AutomationPolicyScope scope,
            String scopeValue
    ) {
        return findAllByOwnerUserIdAndMetaAccountIdAndEnabledTrueAndDeletedAtIsNull(ownerUserId, metaAccountId)
                .stream()
                .filter(policy -> policy.matchesScope(scope, scopeValue))
                .findFirst();
    }

    default List<AutomationPolicyEntity> findAllByOwnerUserIdAndMetaAccountIdAndEnabledTrueAndDeletedAtIsNull(
            String ownerUserId,
            UUID metaAccountId
    ) {
        return findAllByOwnerUserIdAndMetaAccountIdAndEnabledTrueAndDeletedAtIsNullOrderByUpdatedAtDesc(
                ownerUserId,
                metaAccountId
        );
    }

    default Optional<AutomationPolicyEntity> findFirstByOwnerUserIdAndMetaAccountIdAndEnabledTrueOrderByCreatedAtDesc(
            String ownerUserId,
            UUID metaAccountId
    ) {
        return findFirstByOwnerUserIdAndMetaAccountIdAndEnabledTrueAndDeletedAtIsNullOrderByUpdatedAtDesc(
                ownerUserId,
                metaAccountId
        );
    }
}
