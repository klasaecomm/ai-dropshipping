package dev.aidropshipping.metaadsexchange.automation.domain;

import org.junit.jupiter.api.Test;
import java.math.BigDecimal;
import java.time.Instant;
import static org.assertj.core.api.Assertions.assertThat;

class MarketingMetricsTests {
    private QualityEvidence evidence(BigDecimal cost, BigDecimal pending, BigDecimal disputed) {
        return new QualityEvidence(2,QualityEvidence.SOURCE,"PLN","Europe/Warsaw",Instant.now(),true,true,
                new BigDecimal("30"),pending,disputed,new BigDecimal("264"),cost,1L,0L,2L,1L,12);
    }
    private MarketingMetrics metrics(QualityEvidence evidence) {
        return new MarketingMetrics(new BigDecimal("100"),new BigDecimal("300"),new BigDecimal("300"),
                null,new BigDecimal("0.2"),BigDecimal.ZERO,5L,100L,10000L,2L,1L,12,evidence);
    }
    @Test void usesActualAmountsAndSettlementInsteadOfMultiplyingRevenueByEventRates() {
        var metrics = metrics(evidence(new BigDecimal("150"),BigDecimal.ZERO,BigDecimal.ZERO));
        assertThat(metrics.cpa()).isEqualByComparingTo("20.00");
        assertThat(metrics.aov()).isEqualByComparingTo("60.00");
        assertThat(metrics.roas()).isEqualByComparingTo("3.00");
        assertThat(metrics.cvr()).isEqualByComparingTo("0.0500");
        assertThat(metrics.grossMargin()).isEqualByComparingTo("150");
        assertThat(metrics.contributionMargin()).isEqualByComparingTo("14");
        assertThat(metrics.refundAdjustedRoas()).isEqualByComparingTo("2.70");
        assertThat(metrics.supportTicketsPer100Orders()).isEqualByComparingTo("40.00");
        // One refunded order out of five (20%) does not mean refunding 20% of revenue (60).
        assertThat(metrics.refundRate()).isEqualByComparingTo("0.2");
    }
    @Test void absentAmountsAndZeroDenominatorsRemainUnknown() {
        var metrics = MarketingMetrics.unknown();
        assertThat(metrics.adSpend()).isNull();
        assertThat(metrics.roas()).isNull();
        assertThat(metrics.contributionMargin()).isNull();
        assertThat(metrics.refundAdjustedRoas()).isNull();
        var empty = new MarketingMetrics(BigDecimal.ZERO,BigDecimal.ZERO,BigDecimal.ZERO,null,null,null,0,0,0,0,0,0);
        assertThat(empty.cpa()).isNull();
        assertThat(empty.ctr()).isNull();
        assertThat(empty.cvr()).isNull();
        assertThat(empty.aov()).isNull();
    }
    @Test void unknownSupplierCostDoesNotImplyFullMargin() {
        var metrics = metrics(evidence(null,BigDecimal.ZERO,BigDecimal.ZERO));
        assertThat(metrics.grossMargin()).isNull();
        assertThat(metrics.contributionMargin()).isNull();
        assertThat(metrics.refundAdjustedRoas()).isEqualByComparingTo("2.70");
    }
    @Test void unresolvedAdjustmentsDoNotProduceFinalProfitOrSubtractTheSameMoneyTwice() {
        for(var data : new QualityEvidence[]{evidence(BigDecimal.TEN,BigDecimal.ONE,BigDecimal.ZERO),
                evidence(BigDecimal.TEN,BigDecimal.ZERO,BigDecimal.ONE)}) {
            assertThat(metrics(data).contributionMargin()).isNull();
            assertThat(metrics(data).refundAdjustedRoas()).isNull();
        }
    }
    @Test void multiplyingSupportCountDoesNotOverflowLongBeforeDivision() {
        var metrics = new MarketingMetrics(null,null,null,null,null,null,1,1,1,Long.MAX_VALUE,0,0);
        assertThat(metrics.supportTicketsPer100Orders()).isEqualByComparingTo(BigDecimal.valueOf(Long.MAX_VALUE).multiply(BigDecimal.valueOf(100)));
    }
}
