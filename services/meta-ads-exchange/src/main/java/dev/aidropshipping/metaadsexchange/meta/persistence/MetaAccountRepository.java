package dev.aidropshipping.metaadsexchange.meta.persistence;

import org.springframework.data.jpa.repository.JpaRepository;

import java.util.List;
import java.util.Optional;
import java.util.UUID;

public interface MetaAccountRepository extends JpaRepository<MetaAccountEntity, UUID> {

    @org.springframework.data.jpa.repository.Lock(jakarta.persistence.LockModeType.PESSIMISTIC_READ)
    @org.springframework.data.jpa.repository.Query("select account from MetaAccountEntity account where account.id = :id and account.ownerUserId = :owner")
    Optional<MetaAccountEntity> findForLaunchResolution(UUID id,String owner);

    List<MetaAccountEntity> findAllByOwnerUserIdAndStatusNot(String ownerUserId, MetaAccountStatus status);

    List<MetaAccountEntity> findAllByStatus(MetaAccountStatus status);

    Optional<MetaAccountEntity> findByIdAndOwnerUserId(UUID id, String ownerUserId);

    Optional<MetaAccountEntity> findByOwnerUserIdAndMetaAccountId(String ownerUserId, String metaAccountId);
}
