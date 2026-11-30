package dev.aidropshipping.metaadsexchange.meta.persistence;

import org.springframework.data.jpa.repository.JpaRepository;

import java.util.Collection;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

public interface MetaCreativeRepository extends JpaRepository<MetaCreativeEntity, UUID> {

    Optional<MetaCreativeEntity> findByIdAndOwnerUserIdAndMetaAccountId(UUID id, String ownerUserId, UUID metaAccountId);

    List<MetaCreativeEntity> findAllByMetaCreativeIdIn(Collection<String> metaCreativeIds);
}
