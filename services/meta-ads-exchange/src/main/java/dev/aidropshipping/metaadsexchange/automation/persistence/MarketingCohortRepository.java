package dev.aidropshipping.metaadsexchange.automation.persistence;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.time.LocalDate;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

public interface MarketingCohortRepository extends JpaRepository<MarketingCohortEntity, UUID> {

    List<MarketingCohortEntity> findAllByOwnerUserIdAndMetaAccountIdAndCohortDateBetweenOrderByCohortDateDesc(
            String ownerUserId,
            UUID metaAccountId,
            LocalDate dateFrom,
            LocalDate dateTo
    );

    List<MarketingCohortEntity> findAllByOwnerUserIdAndMetaAccountIdAndMetaCampaignIdAndMetaAdsetIdOrderByCohortDateDesc(
            String ownerUserId,
            UUID metaAccountId,
            String metaCampaignId,
            String metaAdsetId
    );

    @Query("""
            select cohort
            from MarketingCohortEntity cohort
            where cohort.ownerUserId = :ownerUserId
              and cohort.metaAccountId = :metaAccountId
              and ((:metaCampaignId is null and cohort.metaCampaignId is null) or cohort.metaCampaignId = :metaCampaignId)
              and ((:metaAdsetId is null and cohort.metaAdsetId is null) or cohort.metaAdsetId = :metaAdsetId)
              and ((:countryCode is null and cohort.countryCode is null) or cohort.countryCode = :countryCode)
              and ((:productId is null and cohort.productId is null) or cohort.productId = :productId)
              and ((:brandId is null and cohort.brandId is null) or cohort.brandId = :brandId)
            order by cohort.cohortDate desc
            """)
    List<MarketingCohortEntity> findAllMatchingQualityScope(
            @Param("ownerUserId") String ownerUserId,
            @Param("metaAccountId") UUID metaAccountId,
            @Param("metaCampaignId") String metaCampaignId,
            @Param("metaAdsetId") String metaAdsetId,
            @Param("countryCode") String countryCode,
            @Param("productId") String productId,
            @Param("brandId") String brandId
    );

    @Query("""
            select cohort
            from MarketingCohortEntity cohort
            where cohort.ownerUserId = :ownerUserId
              and cohort.metaAccountId = :metaAccountId
              and cohort.cohortDate = :cohortDate
              and ((:metaCampaignId is null and cohort.metaCampaignId is null) or cohort.metaCampaignId = :metaCampaignId)
              and ((:metaAdsetId is null and cohort.metaAdsetId is null) or cohort.metaAdsetId = :metaAdsetId)
              and ((:countryCode is null and cohort.countryCode is null) or cohort.countryCode = :countryCode)
              and ((:productId is null and cohort.productId is null) or cohort.productId = :productId)
              and ((:brandId is null and cohort.brandId is null) or cohort.brandId = :brandId)
              and cohort.daysSincePurchase = :daysSincePurchase
            """)
    Optional<MarketingCohortEntity> findExistingScope(
            @Param("ownerUserId") String ownerUserId,
            @Param("metaAccountId") UUID metaAccountId,
            @Param("cohortDate") LocalDate cohortDate,
            @Param("metaCampaignId") String metaCampaignId,
            @Param("metaAdsetId") String metaAdsetId,
            @Param("countryCode") String countryCode,
            @Param("productId") String productId,
            @Param("brandId") String brandId,
            @Param("daysSincePurchase") int daysSincePurchase
    );
}
