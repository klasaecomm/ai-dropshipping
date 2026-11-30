package dev.aidropshipping.metaadsexchange.meta.persistence;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

public interface MetaAdRepository extends JpaRepository<MetaAdEntity, UUID> {

    Optional<MetaAdEntity> findByAdAccountIdAndMetaAdId(String adAccountId, String metaAdId);

    List<MetaAdEntity> findAllByAdAccountIdAndMetaCampaignIdOrderByNameAsc(String adAccountId, String metaCampaignId);

    @Query("select max(ad.lastSyncedAt) from MetaAdEntity ad where ad.adAccountId = :adAccountId")
    Instant findLatestSyncedAt(@Param("adAccountId") String adAccountId);
}
