package dev.aidropshipping.metaadsexchange.meta.persistence;

import org.springframework.data.jpa.repository.JpaRepository;

import java.util.List;
import java.util.UUID;

public interface MetaInstantExperienceRepository extends JpaRepository<MetaInstantExperienceEntity, UUID> {

    List<MetaInstantExperienceEntity> findAllByOwnerUserIdAndMetaAccountIdOrderByCreatedAtDesc(
            String ownerUserId,
            UUID metaAccountId
    );
}
