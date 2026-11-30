package dev.aidropshipping.metaadsexchange.automation.persistence;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import jakarta.persistence.LockModeType;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.time.LocalDate;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

public interface MarketingQualitySnapshotRepository extends JpaRepository<MarketingQualitySnapshotEntity, UUID> {

    @Lock(LockModeType.PESSIMISTIC_READ)
    @Query("select snapshot from MarketingQualitySnapshotEntity snapshot where snapshot.id=:id and snapshot.ownerUserId=:ownerUserId and snapshot.metaAccountId=:metaAccountId")
    Optional<MarketingQualitySnapshotEntity> findForDecision(UUID id, String ownerUserId, UUID metaAccountId);

    Optional<MarketingQualitySnapshotEntity> findFirstByOwnerUserIdAndMetaAccountIdAndMetaCampaignIdAndMetaAdsetIdAndMetaAdIdAndCountryCodeAndProductIdAndBrandIdAndSnapshotDateBeforeOrderBySnapshotDateDesc(
            String ownerUserId, UUID metaAccountId, String metaCampaignId, String metaAdsetId, String metaAdId,
            String countryCode, String productId, String brandId, LocalDate snapshotDate);

    Optional<MarketingQualitySnapshotEntity> findFirstByOwnerUserIdAndMetaAccountIdAndMetaCampaignIdAndMetaAdsetIdAndMetaAdIdAndCountryCodeAndProductIdAndBrandIdOrderBySnapshotDateDesc(
            String ownerUserId, UUID metaAccountId, String metaCampaignId, String metaAdsetId, String metaAdId,
            String countryCode, String productId, String brandId);

    List<MarketingQualitySnapshotEntity> findAllByOwnerUserIdAndMetaAccountIdAndSnapshotDateBetweenOrderBySnapshotDateDesc(
            String ownerUserId,
            UUID metaAccountId,
            LocalDate dateFrom,
            LocalDate dateTo
    );

    Optional<MarketingQualitySnapshotEntity> findFirstByOwnerUserIdAndMetaAccountIdAndMetaCampaignIdAndMetaAdsetIdAndMetaAdIdOrderBySnapshotDateDesc(
            String ownerUserId,
            UUID metaAccountId,
            String metaCampaignId,
            String metaAdsetId,
            String metaAdId
    );

    Optional<MarketingQualitySnapshotEntity> findFirstByOwnerUserIdAndMetaAccountIdAndMetaCampaignIdAndMetaAdsetIdAndMetaAdIdAndSnapshotDateBeforeOrderBySnapshotDateDesc(
            String ownerUserId,
            UUID metaAccountId,
            String metaCampaignId,
            String metaAdsetId,
            String metaAdId,
            LocalDate snapshotDate
    );

    @Query("""
            select snapshot
            from MarketingQualitySnapshotEntity snapshot
            where snapshot.ownerUserId = :ownerUserId
              and snapshot.metaAccountId = :metaAccountId
              and snapshot.snapshotDate = :snapshotDate
              and ((:metaCampaignId is null and snapshot.metaCampaignId is null) or snapshot.metaCampaignId = :metaCampaignId)
              and ((:metaAdsetId is null and snapshot.metaAdsetId is null) or snapshot.metaAdsetId = :metaAdsetId)
              and ((:metaAdId is null and snapshot.metaAdId is null) or snapshot.metaAdId = :metaAdId)
              and ((:countryCode is null and snapshot.countryCode is null) or snapshot.countryCode = :countryCode)
              and ((:productId is null and snapshot.productId is null) or snapshot.productId = :productId)
              and ((:brandId is null and snapshot.brandId is null) or snapshot.brandId = :brandId)
            """)
    Optional<MarketingQualitySnapshotEntity> findExistingScope(
            @Param("ownerUserId") String ownerUserId,
            @Param("metaAccountId") UUID metaAccountId,
            @Param("snapshotDate") LocalDate snapshotDate,
            @Param("metaCampaignId") String metaCampaignId,
            @Param("metaAdsetId") String metaAdsetId,
            @Param("metaAdId") String metaAdId,
            @Param("countryCode") String countryCode,
            @Param("productId") String productId,
            @Param("brandId") String brandId
    );
}
