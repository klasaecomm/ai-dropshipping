package dev.aidropshipping.metaadsexchange.automation.application;

import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import dev.aidropshipping.metaadsexchange.automation.persistence.MarketingCohortEntity;
import dev.aidropshipping.metaadsexchange.automation.persistence.MarketingCohortRepository;
import dev.aidropshipping.metaadsexchange.automation.persistence.MarketingQualitySnapshotEntity;
import dev.aidropshipping.metaadsexchange.automation.persistence.MarketingQualitySnapshotRepository;
import dev.aidropshipping.metaadsexchange.meta.application.MetaAccountService;
import dev.aidropshipping.metaadsexchange.meta.application.MetaCampaignBusinessBindingService;
import dev.aidropshipping.metaadsexchange.meta.application.MetaCampaignBusinessBinding;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaCampaignRepository;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAdSetRepository;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAdRepository;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAccountEntity;
import java.time.Instant;
import java.time.ZoneId;
import java.util.Objects;
import dev.aidropshipping.metaadsexchange.web.dto.MarketingCohortRequest;
import dev.aidropshipping.metaadsexchange.web.dto.MarketingQualitySnapshotRequest;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import java.util.Locale;
import java.util.UUID;

@Service
@RequiredArgsConstructor
public class MarketingQualityService {

    private final MetaAccountService accountService;
    private final MarketingQualitySnapshotRepository snapshotRepository;
    private final MarketingCohortRepository cohortRepository;
    private final MetaCampaignBusinessBindingService businessBindingService;
    private final MetaCampaignRepository campaignRepository;
    private final MetaAdSetRepository adSetRepository;
    private final MetaAdRepository adRepository;

    @Transactional
    public void ingestVerifiedBatch(UUID accountId, String owner, List<MarketingQualitySnapshotRequest> requests) {
        for (var request : requests) {
            if (request.qualityEvidence() == null) throw new IllegalArgumentException("Verified batch requires source evidence");
            ingestSnapshot(accountId,owner,request);
        }
    }

    @Transactional
    public MarketingQualitySnapshotEntity ingestSnapshot(UUID accountId, String ownerUserId, MarketingQualitySnapshotRequest request) {
        if (request == null) {
            throw new IllegalArgumentException("request is required");
        }
        var account = accountService.get(accountId, ownerUserId);
        validateSnapshot(request);
        validateEvidence(accountId, ownerUserId, account, request);
        LocalDate snapshotDate = request.snapshotDate() != null ? request.snapshotDate() : AccountDay.today(account);
        String countryCode = normalizeCountryCode(request.countryCode());
        MarketingQualitySnapshotEntity.MarketingQualitySnapshotCreation creation = snapshotCreation(
                accountId,
                ownerUserId,
                request,
                snapshotDate,
                countryCode
        );
        MarketingQualitySnapshotEntity snapshot = snapshotRepository.findExistingScope(
                        ownerUserId,
                        accountId,
                        snapshotDate,
                        request.metaCampaignId(),
                        request.metaAdsetId(),
                        request.metaAdId(),
                        countryCode,
                        request.productId(),
                        request.brandId()
                )
                .map(existing -> {
                    var previousEvidence = existing.qualityEvidence();
                    if (previousEvidence != null && (request.qualityEvidence() == null
                            || request.qualityEvidence().observedAt().isBefore(previousEvidence.observedAt())))
                        throw new IllegalArgumentException("Cannot replace verified quality evidence with older or unverified data");
                    existing.update(creation);
                    return existing;
                })
                .orElseGet(() -> MarketingQualitySnapshotEntity.create(creation));
        return snapshotRepository.save(snapshot);
    }

    @Transactional
    public MarketingCohortEntity ingestCohort(UUID accountId, String ownerUserId, MarketingCohortRequest request) {
        if (request == null) {
            throw new IllegalArgumentException("request is required");
        }
        var account = accountService.get(accountId, ownerUserId);
        validateCohort(request);
        LocalDate cohortDate = request.cohortDate() != null ? request.cohortDate() : AccountDay.today(account);
        int daysSincePurchase = request.daysSincePurchase() != null ? request.daysSincePurchase() : 0;
        String countryCode = normalizeCountryCode(request.countryCode());
        MarketingCohortEntity.MarketingCohortCreation creation = cohortCreation(
                accountId,
                ownerUserId,
                request,
                cohortDate,
                daysSincePurchase,
                countryCode
        );
        MarketingCohortEntity cohort = cohortRepository.findExistingScope(
                        ownerUserId,
                        accountId,
                        cohortDate,
                        request.metaCampaignId(),
                        request.metaAdsetId(),
                        countryCode,
                        request.productId(),
                        request.brandId(),
                        Math.max(daysSincePurchase, 0)
                )
                .map(existing -> {
                    existing.update(creation);
                    return existing;
                })
                .orElseGet(() -> MarketingCohortEntity.create(creation));
        return cohortRepository.save(cohort);
    }

    public List<MarketingQualitySnapshotEntity> listSnapshots(UUID accountId, String ownerUserId, LocalDate from, LocalDate to) {
        var account = accountService.get(accountId, ownerUserId);
        DateRange range = resolveDateRange(from, to, 30, AccountDay.today(account));
        return snapshotRepository.findAllByOwnerUserIdAndMetaAccountIdAndSnapshotDateBetweenOrderBySnapshotDateDesc(
                ownerUserId,
                accountId,
                range.from(),
                range.to()
        );
    }

    public List<MarketingCohortEntity> listCohorts(UUID accountId, String ownerUserId, LocalDate from, LocalDate to) {
        var account = accountService.get(accountId, ownerUserId);
        DateRange range = resolveDateRange(from, to, 90, AccountDay.today(account));
        return cohortRepository.findAllByOwnerUserIdAndMetaAccountIdAndCohortDateBetweenOrderByCohortDateDesc(
                ownerUserId,
                accountId,
                range.from(),
                range.to()
        );
    }

    private static MarketingQualitySnapshotEntity.MarketingQualitySnapshotCreation snapshotCreation(
            UUID accountId,
            String ownerUserId,
            MarketingQualitySnapshotRequest request,
            LocalDate snapshotDate,
            String countryCode
    ) {
        return MarketingQualitySnapshotEntity.MarketingQualitySnapshotCreation.builder()
                .ownerUserId(ownerUserId)
                .metaAccountId(accountId)
                .qualityEvidence(request.qualityEvidence())
                .snapshotDate(snapshotDate)
                .metaCampaignId(request.metaCampaignId())
                .metaAdsetId(request.metaAdsetId())
                .metaAdId(request.metaAdId())
                .countryCode(countryCode)
                .productId(request.productId())
                .brandId(request.brandId())
                .spend(request.spend())
                .attributedRevenue(request.attributedRevenue())
                .totalRevenue(request.totalRevenue())
                .grossMarginRate(request.grossMarginRate())
                .refundRate(request.refundRate())
                .chargebackRate(request.chargebackRate())
                .purchases(request.purchases())
                .clicks(request.clicks())
                .impressions(request.impressions())
                .supportTickets(request.supportTickets())
                .deliveryComplaints(request.deliveryComplaints())
                .cashConversionCycleDays(request.cashConversionCycleDays() != null ? request.cashConversionCycleDays() : 0)
                .build();
    }

    private static MarketingCohortEntity.MarketingCohortCreation cohortCreation(
            UUID accountId,
            String ownerUserId,
            MarketingCohortRequest request,
            LocalDate cohortDate,
            int daysSincePurchase,
            String countryCode
    ) {
        return MarketingCohortEntity.MarketingCohortCreation.builder()
                .ownerUserId(ownerUserId)
                .metaAccountId(accountId)
                .cohortDate(cohortDate)
                .metaCampaignId(request.metaCampaignId())
                .metaAdsetId(request.metaAdsetId())
                .countryCode(countryCode)
                .productId(request.productId())
                .brandId(request.brandId())
                .daysSincePurchase(daysSincePurchase)
                .orders(request.orders())
                .repeatOrders(request.repeatOrders())
                .refundedOrders(request.refundedOrders())
                .chargebackOrders(request.chargebackOrders())
                .supportTickets(request.supportTickets())
                .deliveryComplaints(request.deliveryComplaints())
                .revenue(request.revenue())
                .grossMargin(request.grossMargin())
                .build();
    }

    public void validateForDecision(UUID accountId, String owner, MarketingQualitySnapshotEntity snapshot) {
        if (snapshot == null || snapshot.qualityEvidence() == null
                || !Objects.equals(snapshot.getMetaAccountId(),accountId) || !Objects.equals(snapshot.getOwnerUserId(),owner))
            throw new IllegalArgumentException("Fresh verified quality evidence is required before a Meta action");
        var account = accountService.get(accountId,owner);
        validateEvidence(accountId,owner,account,new MarketingQualitySnapshotRequest(
                snapshot.getSnapshotDate(),snapshot.getMetaCampaignId(),snapshot.getMetaAdsetId(),snapshot.getMetaAdId(),
                snapshot.getCountryCode(),snapshot.getProductId(),snapshot.getBrandId(),snapshot.getSpend(),
                snapshot.getAttributedRevenue(),snapshot.getTotalRevenue(),snapshot.getGrossMarginRate(),
                snapshot.getRefundRate(),snapshot.getChargebackRate(),snapshot.getPurchases(),snapshot.getClicks(),
                snapshot.getImpressions(),snapshot.getSupportTickets(),snapshot.getDeliveryComplaints(),
                snapshot.getCashConversionCycleDays(),snapshot.qualityEvidence()));
    }

    private void validateEvidence(UUID accountId, String owner, MetaAccountEntity account, MarketingQualitySnapshotRequest request) {
        var evidence = request.qualityEvidence();
        if (evidence == null) return; // historical input remains explicitly unverified
        if (!evidence.freshAt(Instant.now())) throw new IllegalArgumentException("Quality evidence is stale or from the future");
        if (!Objects.equals(evidence.currency(), account.getCurrency()) || !Objects.equals(evidence.timezone(), account.getTimezone()))
            throw new IllegalArgumentException("Quality evidence currency or timezone does not match the account");
        if (request.snapshotDate() == null || request.snapshotDate().isAfter(LocalDate.now(ZoneId.of(evidence.timezone()))))
            throw new IllegalArgumentException("Quality evidence requires an explicit non-future snapshot date");
        if (request.metaCampaignId() == null || request.metaCampaignId().isBlank()
                || request.countryCode() != null || (request.metaAdId() != null && request.metaAdsetId() == null))
            throw new IllegalArgumentException("Version 2 evidence requires campaign/day, adset/day or ad/day without country breakdowns");
        var campaign = campaignRepository.findByAdAccountIdAndMetaCampaignId(account.getMetaAccountId(),request.metaCampaignId())
                .orElseThrow(()->new IllegalArgumentException("Quality campaign not found in this account"));
        if (request.metaAdsetId() != null) {
            var adset = adSetRepository.findByAdAccountIdAndMetaAdSetId(account.getMetaAccountId(), request.metaAdsetId())
                    .orElseThrow(()->new IllegalArgumentException("Quality ad set not found in this account"));
            if (!Objects.equals(adset.getMetaCampaignId(), request.metaCampaignId()))
                throw new IllegalArgumentException("Quality ad set does not belong to this campaign");
        }
        if (request.metaAdId() != null) {
            var ad = adRepository.findByAdAccountIdAndMetaAdId(account.getMetaAccountId(), request.metaAdId())
                    .orElseThrow(()->new IllegalArgumentException("Quality ad not found in this account"));
            if (!Objects.equals(ad.getMetaCampaignId(), request.metaCampaignId()) || !Objects.equals(ad.getMetaAdSetId(), request.metaAdsetId()))
                throw new IllegalArgumentException("Quality ad does not belong to this ad set and campaign");
        }
        var binding = businessBindingService.resolve(accountId,owner,account.getMetaAccountId(),List.of(campaign)).get(request.metaCampaignId());
        if (binding == null || binding.status() != MetaCampaignBusinessBinding.Status.VERIFIED
                || !Objects.equals(binding.productId(),request.productId()) || !Objects.equals(binding.brandId(),request.brandId()))
            throw new IllegalArgumentException("Quality scope does not match the persisted campaign business binding");
        if (evidence.adsComplete() && (request.spend() == null || request.clicks() == null || request.impressions() == null))
            throw new IllegalArgumentException("Complete ad evidence requires spend, clicks and impressions");
        if (evidence.paymentsComplete()) {
            if (request.purchases() == null || request.totalRevenue() == null || request.attributedRevenue() == null
                    || request.totalRevenue().compareTo(request.attributedRevenue()) != 0)
                throw new IllegalArgumentException("Campaign revenue must contain only its confirmed UTM payments");
            if (evidence.refundedAmount().compareTo(request.totalRevenue()) > 0
                    || evidence.refundedOrders() > request.purchases() || evidence.disputedOrders() > request.purchases())
                throw new IllegalArgumentException("Adjustments exceed the confirmed campaign payment scope");
        }
    }

    private static void validateSnapshot(MarketingQualitySnapshotRequest request) {
        requireNonNegative(request.spend(), "spend");
        requireNonNegative(request.attributedRevenue(), "attributedRevenue");
        requireNonNegative(request.totalRevenue(), "totalRevenue");
        requireRate(request.refundRate(), "refundRate");
        requireRate(request.chargebackRate(), "chargebackRate");
        requireMaxRate(request.grossMarginRate(), "grossMarginRate");
        requireNonNegative(request.purchases(), "purchases");
        requireNonNegative(request.clicks(), "clicks");
        requireNonNegative(request.impressions(), "impressions");
        requireNonNegative(request.supportTickets(), "supportTickets");
        requireNonNegative(request.deliveryComplaints(), "deliveryComplaints");
        requireNonNegative(request.cashConversionCycleDays(), "cashConversionCycleDays");
        requireNotGreaterThan(request.clicks(), value(request.impressions()), "clicks", "impressions");
        normalizeCountryCode(request.countryCode());
    }

    private static void validateCohort(MarketingCohortRequest request) {
        requireNonNegative(request.daysSincePurchase(), "daysSincePurchase");
        requireNonNegative(request.orders(), "orders");
        requireNonNegative(request.repeatOrders(), "repeatOrders");
        requireNonNegative(request.refundedOrders(), "refundedOrders");
        requireNonNegative(request.chargebackOrders(), "chargebackOrders");
        requireNonNegative(request.supportTickets(), "supportTickets");
        requireNonNegative(request.deliveryComplaints(), "deliveryComplaints");
        requireNonNegative(request.revenue(), "revenue");
        normalizeCountryCode(request.countryCode());

        long orders = value(request.orders());
        requireNotGreaterThan(request.repeatOrders(), orders, "repeatOrders", "orders");
        requireNotGreaterThan(request.refundedOrders(), orders, "refundedOrders", "orders");
        requireNotGreaterThan(request.chargebackOrders(), orders, "chargebackOrders", "orders");
    }

    private static void requireRate(BigDecimal value, String fieldName) {
        if (value == null) {
            return;
        }
        if (value.compareTo(BigDecimal.ZERO) < 0 || value.compareTo(BigDecimal.ONE) > 0) {
            throw new IllegalArgumentException(fieldName + " must be between 0 and 1");
        }
    }

    private static void requireMaxRate(BigDecimal value, String fieldName) {
        if (value != null && value.compareTo(BigDecimal.ONE) > 0) {
            throw new IllegalArgumentException(fieldName + " must not be greater than 1");
        }
    }

    private static void requireNonNegative(BigDecimal value, String fieldName) {
        if (value != null && value.compareTo(BigDecimal.ZERO) < 0) {
            throw new IllegalArgumentException(fieldName + " must not be negative");
        }
    }

    private static void requireNonNegative(Long value, String fieldName) {
        if (value != null && value < 0) {
            throw new IllegalArgumentException(fieldName + " must not be negative");
        }
    }

    private static void requireNonNegative(Integer value, String fieldName) {
        if (value != null && value < 0) {
            throw new IllegalArgumentException(fieldName + " must not be negative");
        }
    }

    private static void requireNotGreaterThan(Long value, long max, String fieldName, String maxFieldName) {
        if (value != null && value > max) {
            throw new IllegalArgumentException(fieldName + " must not be greater than " + maxFieldName);
        }
    }

    private static long value(Long value) {
        return value != null ? value : 0;
    }

    private static DateRange resolveDateRange(LocalDate from, LocalDate to, int defaultDaysBack, LocalDate today) {
        LocalDate resolvedTo = to != null ? to : today;
        LocalDate resolvedFrom = from != null ? from : resolvedTo.minusDays(defaultDaysBack);
        if (resolvedFrom.isAfter(resolvedTo)) {
            throw new IllegalArgumentException("dateFrom must be before or equal to dateTo");
        }
        return new DateRange(resolvedFrom, resolvedTo);
    }

    private static String normalizeCountryCode(String value) {
        if (value == null || value.isBlank()) {
            return null;
        }
        String countryCode = value.trim().toUpperCase(Locale.ROOT);
        if (!countryCode.matches("[A-Z]{2}")) {
            throw new IllegalArgumentException("countryCode must be an ISO 3166-1 alpha-2 code");
        }
        return countryCode;
    }

    private record DateRange(LocalDate from, LocalDate to) {
    }
}
