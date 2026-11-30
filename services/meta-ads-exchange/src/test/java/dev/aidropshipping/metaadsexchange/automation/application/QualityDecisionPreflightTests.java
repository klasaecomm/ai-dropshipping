package dev.aidropshipping.metaadsexchange.automation.application;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import dev.aidropshipping.metaadsexchange.automation.domain.QualityEvidence;
import dev.aidropshipping.metaadsexchange.automation.persistence.MarketingQualitySnapshotEntity;
import dev.aidropshipping.metaadsexchange.web.dto.MarketingQualitySnapshotRequest;
import java.math.BigDecimal;
import java.time.*;
import java.util.*;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;
import static org.mockito.ArgumentMatchers.*;

class QualityDecisionPreflightTests {
    final MarketingQualityRefreshService source=mock(MarketingQualityRefreshService.class);
    final QualityDecisionPreflight service=new QualityDecisionPreflight(source,new ObjectMapper().findAndRegisterModules());
    final LocalDate day=LocalDate.now();
    final QualityEvidence evidence=new QualityEvidence(2,QualityEvidence.SOURCE,"PLN","Europe/Warsaw",Instant.now(),true,true,
            BigDecimal.ZERO,BigDecimal.ZERO,BigDecimal.ZERO,new BigDecimal("950.00"),null,0L,0L,null,null,null);
    final MarketingQualitySnapshotEntity snapshot=MarketingQualitySnapshotEntity.create(MarketingQualitySnapshotEntity.MarketingQualitySnapshotCreation.builder()
            .ownerUserId("owner").metaAccountId(UUID.randomUUID()).snapshotDate(day).metaCampaignId("100001").metaAdsetId("200001")
            .productId("product").brandId("brand").spend(new BigDecimal("100.00")).attributedRevenue(new BigDecimal("1000.00"))
            .totalRevenue(new BigDecimal("1000.00")).purchases(10L).clicks(100L).impressions(1000L).qualityEvidence(evidence).build());
    MarketingQualitySnapshotRequest request(QualityEvidence evidence,String spend) {
        return new MarketingQualitySnapshotRequest(day,"100001","200001",null,null,"product","brand",new BigDecimal(spend),
                new BigDecimal("1000"),new BigDecimal("1000"),null,null,null,10L,100L,1000L,null,null,null,evidence);
    }
    void observed(MarketingQualitySnapshotRequest request) {
        when(source.observe(any(),any(),any(),any())).thenReturn(new MarketingQualityRefreshService.Observation(List.of(request),0,Instant.now()));
    }
    @Test void sameAmountsWithDifferentDecimalScaleRemainTheSameEvidence() {
        observed(request(evidence,"100"));assertThatCode(()->service.verify(snapshot,null)).doesNotThrowAnyException();
    }
    @Test void newMetaSpendInvalidatesApproval() {
        observed(request(evidence,"100.01"));assertThatThrownBy(()->service.verify(snapshot,null)).hasMessageContaining("changed");
    }
    @Test void aNewStripeRefundOrPendingReconciliationInvalidatesApproval() {
        var changed=new QualityEvidence(2,QualityEvidence.SOURCE,"PLN","Europe/Warsaw",Instant.now(),true,false,
                new BigDecimal("100"),BigDecimal.ZERO,BigDecimal.ZERO,null,null,1L,0L,null,null,null);
        observed(request(changed,"100"));assertThatThrownBy(()->service.verify(snapshot,null)).hasMessageContaining("changed");
    }
    @Test void refreshedObservationTimeAloneDoesNotBlockApproval() {
        var refreshed=new QualityEvidence(2,QualityEvidence.SOURCE,"PLN","Europe/Warsaw",Instant.now().plusMillis(1),true,true,
                BigDecimal.ZERO,BigDecimal.ZERO,BigDecimal.ZERO,new BigDecimal("950"),null,0L,0L,null,null,null);
        observed(request(refreshed,"100"));assertThatCode(()->service.verify(snapshot,null)).doesNotThrowAnyException();
    }
    @Test void previousDayMustStillMatchForComparativeRules() {
        var previous=MarketingQualitySnapshotEntity.create(MarketingQualitySnapshotEntity.MarketingQualitySnapshotCreation.builder()
                .ownerUserId("owner").metaAccountId(snapshot.getMetaAccountId()).snapshotDate(day.minusDays(1)).metaCampaignId("100001").metaAdsetId("200001")
                .productId("product").brandId("brand").spend(new BigDecimal("100")).attributedRevenue(new BigDecimal("1000"))
                .totalRevenue(new BigDecimal("1000")).purchases(10L).clicks(100L).impressions(1000L).qualityEvidence(evidence).build());
        observed(request(evidence,"100"));
        assertThatThrownBy(()->service.verify(snapshot,previous)).hasMessageContaining("changed");
        verify(source).observe(snapshot.getMetaAccountId(),"owner",day.minusDays(1),day);
    }

    @Test void missingScopeOrSourceFailureCannotApprove() {
        when(source.observe(any(),any(),any(),any())).thenReturn(new MarketingQualityRefreshService.Observation(List.of(),1,Instant.now()));
        assertThatThrownBy(()->service.verify(snapshot,null)).hasMessageContaining("changed");
        when(source.observe(any(),any(),any(),any())).thenThrow(new IllegalStateException("unavailable"));
        assertThatThrownBy(()->service.verify(snapshot,null)).hasMessageContaining("unavailable");
    }
}
