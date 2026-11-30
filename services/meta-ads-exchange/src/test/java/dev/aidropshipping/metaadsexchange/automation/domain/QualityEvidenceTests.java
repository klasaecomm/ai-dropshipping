package dev.aidropshipping.metaadsexchange.automation.domain;

import org.junit.jupiter.api.Test;
import java.time.Instant;
import java.math.BigDecimal;
import static org.assertj.core.api.Assertions.*;

class QualityEvidenceTests {
    private final Instant now = Instant.parse("2026-09-08T12:00:00Z");
    private QualityEvidence evidence(boolean complete, BigDecimal refunded, BigDecimal pending, BigDecimal disputed, Instant observed) {
        return new QualityEvidence(2,"STRIPE_UTM_LEDGER","PLN","Europe/Warsaw",observed,true,complete,
                refunded,pending,disputed,new BigDecimal("-10.50"),null,0L,0L,null,null,null);
    }
    @Test void unknownCostsAndCustomerQualityRemainUnknownAndSettlementCanBeNegative() {
        var data = evidence(true,BigDecimal.ZERO,BigDecimal.ZERO,BigDecimal.ZERO,now);
        assertThat(data.supplierCost()).isNull();
        assertThat(data.supportTickets()).isNull();
        assertThat(data.deliveryComplaints()).isNull();
        assertThat(data.cashConversionCycleDays()).isNull();
        assertThat(data.settlementNet()).isNegative();
        assertThat(data.settledRevenueKnown()).isTrue();
    }
    @Test void incompleteAdjustmentsCannotBePresentedAsComplete() {
        assertThatThrownBy(()->evidence(true,null,BigDecimal.ZERO,BigDecimal.ZERO,now)).isInstanceOf(IllegalArgumentException.class);
        assertThat(evidence(false,null,null,null,now).settledRevenueKnown()).isFalse();
    }
    @Test void pendingRefundAndDisputePreventFinalRevenueWithoutSubtractingThemTwice() {
        assertThat(evidence(true,BigDecimal.ONE,BigDecimal.ONE,BigDecimal.ZERO,now).settledRevenueKnown()).isFalse();
        assertThat(evidence(true,BigDecimal.ONE,BigDecimal.ZERO,BigDecimal.ONE,now).settledRevenueKnown()).isFalse();
    }
    @Test void futureAndStaleEvidenceAreNotFresh() {
        assertThat(evidence(true,BigDecimal.ZERO,BigDecimal.ZERO,BigDecimal.ZERO,now.minusSeconds(901)).freshAt(now)).isFalse();
        assertThat(evidence(true,BigDecimal.ZERO,BigDecimal.ZERO,BigDecimal.ZERO,now.plusSeconds(31)).freshAt(now)).isFalse();
        assertThat(evidence(true,BigDecimal.ZERO,BigDecimal.ZERO,BigDecimal.ZERO,now).freshAt(now)).isTrue();
    }
    @Test void unsupportedSourceAndCurrencyAreRejected() {
        assertThatThrownBy(()->new QualityEvidence(1,"STRIPE_UTM_LEDGER","PLN","Europe/Warsaw",now,false,false,null,null,null,null,null,null,null,null,null,null)).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(()->new QualityEvidence(2,"OTHER","PLN","Europe/Warsaw",now,false,false,null,null,null,null,null,null,null,null,null,null)).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(()->new QualityEvidence(2,"STRIPE_UTM_LEDGER",null,"Europe/Warsaw",now,false,false,null,null,null,null,null,null,null,null,null,null)).isInstanceOf(IllegalArgumentException.class);
    }
}
