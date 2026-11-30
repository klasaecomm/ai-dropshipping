package dev.aidropshipping.metaadsexchange.meta.persistence;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

public interface MetaAdSetRepository extends JpaRepository<MetaAdSetEntity, UUID> {

    Optional<MetaAdSetEntity> findByAdAccountIdAndMetaAdSetId(String adAccountId, String metaAdSetId);

    Page<MetaAdSetEntity> findAllByAdAccountId(String adAccountId, Pageable pageable);

    List<MetaAdSetEntity> findAllByAdAccountIdAndMetaCampaignIdOrderByNameAsc(String adAccountId, String metaCampaignId);

    @Query("""
            select adSet
            from MetaAdSetEntity adSet
            where adSet.adAccountId = :adAccountId
              and (
                    :searchPattern is null
                    or lower(coalesce(adSet.name, '')) like :searchPattern
                    or lower(adSet.metaAdSetId) like :searchPattern
                    or lower(adSet.metaCampaignId) like :searchPattern
                  )
              and (:campaignId is null or adSet.metaCampaignId = :campaignId)
              and (:status is null or upper(adSet.status) = :status)
              and (:effectiveStatus is null or upper(adSet.effectiveStatus) = :effectiveStatus)
            """)
    Page<MetaAdSetEntity> findAllByFilters(
            @Param("adAccountId") String adAccountId,
            @Param("searchPattern") String searchPattern,
            @Param("campaignId") String campaignId,
            @Param("status") String status,
            @Param("effectiveStatus") String effectiveStatus,
            Pageable pageable
    );

    @Query("select max(adSet.lastSyncedAt) from MetaAdSetEntity adSet where adSet.adAccountId = :adAccountId")
    Instant findLatestSyncedAt(@Param("adAccountId") String adAccountId);
}
