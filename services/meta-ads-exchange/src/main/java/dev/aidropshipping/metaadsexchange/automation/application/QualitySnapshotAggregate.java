package dev.aidropshipping.metaadsexchange.automation.application;

import dev.aidropshipping.metaadsexchange.automation.domain.MarketingMetrics;
import dev.aidropshipping.metaadsexchange.automation.domain.QualityEvidence;
import dev.aidropshipping.metaadsexchange.automation.persistence.MarketingQualitySnapshotEntity;
import dev.aidropshipping.metaadsexchange.meta.application.MetaCampaignBusinessBinding;
import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.time.temporal.ChronoUnit;
import java.util.*;
import java.util.function.Function;

/** Sums disjoint, persisted campaign/day scopes only after checking the complete requested grid. */
public final class QualitySnapshotAggregate {
    private QualitySnapshotAggregate() {}
    public record Result(MarketingMetrics metrics, String status, long observedDays, long expectedDays,
                         long unverifiedSnapshots, Instant observedAt) {}

    public static Result calculate(List<MarketingQualitySnapshotEntity> snapshots,
            Map<String, MetaCampaignBusinessBinding> bindings, String currency, String timezone,
            LocalDate from, LocalDate to) {
        Map<String, MetaCampaignBusinessBinding> verifiedBindings = new HashMap<>();
        bindings.forEach((id,binding)-> {
            if (binding.status() == MetaCampaignBusinessBinding.Status.VERIFIED) verifiedBindings.put(id,binding);
        });
        long expected = Math.multiplyExact(ChronoUnit.DAYS.between(from,to)+1, verifiedBindings.size());
        List<MarketingQualitySnapshotEntity> verified = snapshots.stream().filter(s->s.qualityEvidence()!=null
                && s.getMetaAdsetId()==null && s.getMetaAdId()==null).toList();
        long excluded = snapshots.stream().filter(s->s.qualityEvidence()==null).count();
        if (bindings.values().stream().anyMatch(binding -> binding.status() == MetaCampaignBusinessBinding.Status.CONFLICT))
            return unknown("CONFLICTING_SCOPE",0,expected,excluded,null);
        if (verifiedBindings.isEmpty()) return unknown("NO_BOUND_CAMPAIGNS",0,expected,excluded,null);
        Set<String> seen = new HashSet<>();
        for (var snapshot : verified) {
            var evidence = snapshot.qualityEvidence();
            var binding = verifiedBindings.get(snapshot.getMetaCampaignId());
            if (binding == null || !Objects.equals(currency,evidence.currency()) || !Objects.equals(timezone,evidence.timezone())
                    || !Objects.equals(binding.productId(),snapshot.getProductId()) || !Objects.equals(binding.brandId(),snapshot.getBrandId())
                    || snapshot.getMetaAdsetId()!=null || snapshot.getMetaAdId()!=null || snapshot.getCountryCode()!=null
                    || snapshot.getSnapshotDate().isBefore(from) || snapshot.getSnapshotDate().isAfter(to)
                    || !seen.add(snapshot.getMetaCampaignId()+":"+snapshot.getSnapshotDate())) {
                return unknown("CONFLICTING_SCOPE",seen.size(),expected,excluded,null);
            }
        }
        Instant observed = verified.stream().map(s->s.qualityEvidence().observedAt()).min(Instant::compareTo).orElse(null);
        if (verified.isEmpty()) return unknown(excluded > 0 ? "UNVERIFIED" : "NO_DATA",0,expected,excluded,observed);
        if (seen.size()!=expected) return unknown("MISSING_DAYS",seen.size(),expected,excluded,observed);
        var metrics = verified.stream().map(MarketingQualitySnapshotEntity::toMetrics).toList();
        var evidence = verified.stream().map(MarketingQualitySnapshotEntity::qualityEvidence).toList();
        boolean ads = evidence.stream().allMatch(QualityEvidence::adsComplete);
        boolean payments = evidence.stream().allMatch(QualityEvidence::paymentsComplete);
        var totalEvidence = new QualityEvidence(2, QualityEvidence.SOURCE,currency,timezone,observed,ads,payments,
                sum(evidence,QualityEvidence::refundedAmount),sum(evidence,QualityEvidence::pendingRefundAmount),
                sum(evidence,QualityEvidence::disputedAmount),sum(evidence,QualityEvidence::settlementNet),sum(evidence,QualityEvidence::supplierCost),
                count(evidence,QualityEvidence::refundedOrders),count(evidence,QualityEvidence::disputedOrders),
                count(metrics,MarketingMetrics::supportTickets),count(metrics,MarketingMetrics::deliveryComplaints),
                metrics.stream().anyMatch(m->m.cashConversionCycleDays()==null) ? null
                        : metrics.stream().mapToInt(MarketingMetrics::cashConversionCycleDays).max().orElseThrow());
        var total = new MarketingMetrics(sum(metrics,MarketingMetrics::adSpend),sum(metrics,MarketingMetrics::attributedRevenue),
                sum(metrics,MarketingMetrics::totalRevenue),null,null,null,count(metrics,MarketingMetrics::purchases),
                count(metrics,MarketingMetrics::clicks),count(metrics,MarketingMetrics::impressions),
                totalEvidence.supportTickets(),totalEvidence.deliveryComplaints(),totalEvidence.cashConversionCycleDays(),totalEvidence);
        return new Result(total, ads && payments ? "RECORDED_CAMPAIGNS" : "PARTIAL_METRICS",seen.size(),expected,excluded,observed);
    }
    private static Result unknown(String status, long observed, long expected, long unverified, Instant at) {
        return new Result(MarketingMetrics.unknown(),status,observed,expected,unverified,at);
    }
    private static <T> BigDecimal sum(List<T> values, Function<T,BigDecimal> field) {
        BigDecimal total = BigDecimal.ZERO;
        for (T value : values) {
            BigDecimal amount = field.apply(value);
            if (amount == null) return null;
            total = total.add(amount);
        }
        return total;
    }
    private static <T> Long count(List<T> values, Function<T,Long> field) {
        long total = 0;
        for (T value : values) {
            Long number = field.apply(value);
            if (number == null) return null;
            total = Math.addExact(total,number);
        }
        return total;
    }
}
