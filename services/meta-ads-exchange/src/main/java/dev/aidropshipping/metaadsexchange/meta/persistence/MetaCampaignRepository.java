package dev.aidropshipping.metaadsexchange.meta.persistence;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.time.Instant;
import java.util.Optional;
import java.util.UUID;

public interface MetaCampaignRepository extends JpaRepository<MetaCampaignEntity, UUID> {

    Optional<MetaCampaignEntity> findByAdAccountIdAndMetaCampaignId(String adAccountId, String metaCampaignId);

    Page<MetaCampaignEntity> findAllByAdAccountId(String adAccountId, Pageable pageable);

    @Query("""
            select campaign
            from MetaCampaignEntity campaign
            where campaign.adAccountId = :adAccountId
              and (
                    :searchPattern is null
                    or lower(coalesce(campaign.name, '')) like :searchPattern
                    or lower(campaign.metaCampaignId) like :searchPattern
                  )
              and (:status is null or upper(campaign.status) = :status)
              and (:effectiveStatus is null or upper(campaign.effectiveStatus) = :effectiveStatus)
            """)
    Page<MetaCampaignEntity> findAllByFilters(
            @Param("adAccountId") String adAccountId,
            @Param("searchPattern") String searchPattern,
            @Param("status") String status,
            @Param("effectiveStatus") String effectiveStatus,
            Pageable pageable
    );

    @Query("select max(campaign.lastSyncedAt) from MetaCampaignEntity campaign where campaign.adAccountId = :adAccountId")
    Instant findLatestSyncedAt(@Param("adAccountId") String adAccountId);
}
