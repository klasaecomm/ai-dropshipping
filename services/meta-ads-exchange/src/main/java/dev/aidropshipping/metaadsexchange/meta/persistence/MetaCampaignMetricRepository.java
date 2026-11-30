package dev.aidropshipping.metaadsexchange.meta.persistence;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.time.Instant;
import java.time.LocalDate;
import java.util.Optional;
import java.util.UUID;

public interface MetaCampaignMetricRepository extends JpaRepository<MetaCampaignMetricEntity, UUID> {

    Optional<MetaCampaignMetricEntity> findByAdAccountIdAndMetaCampaignIdAndDateStartAndDateStop(
            String adAccountId,
            String metaCampaignId,
            LocalDate dateStart,
            LocalDate dateStop
    );

    @Query("select max(metric.lastSyncedAt) from MetaCampaignMetricEntity metric where metric.adAccountId = :adAccountId")
    Instant findLatestSyncedAt(@Param("adAccountId") String adAccountId);
}
