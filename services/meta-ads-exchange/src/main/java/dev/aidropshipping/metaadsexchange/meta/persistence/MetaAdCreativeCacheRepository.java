package dev.aidropshipping.metaadsexchange.meta.persistence;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.time.Instant;
import java.util.Collection;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

public interface MetaAdCreativeCacheRepository extends JpaRepository<MetaAdCreativeCacheEntity, UUID> {

    Optional<MetaAdCreativeCacheEntity> findByAdAccountIdAndMetaCreativeId(String adAccountId, String metaCreativeId);

    List<MetaAdCreativeCacheEntity> findAllByAdAccountIdAndMetaCreativeIdIn(
            String adAccountId,
            Collection<String> metaCreativeIds
    );

    @Query("select max(creative.lastSyncedAt) from MetaAdCreativeCacheEntity creative where creative.adAccountId = :adAccountId")
    Instant findLatestSyncedAt(@Param("adAccountId") String adAccountId);
}
