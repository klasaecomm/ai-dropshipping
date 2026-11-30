package dev.aidropshipping.metaadsexchange.meta.persistence;

import org.springframework.data.jpa.repository.JpaRepository;

import java.util.UUID;

public interface MetaAudienceUserUploadRepository extends JpaRepository<MetaAudienceUserUploadEntity, UUID> {
}
