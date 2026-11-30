package dev.aidropshipping.metaadsexchange.automation.application;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import dev.aidropshipping.metaadsexchange.automation.domain.QualityEvidence;
import dev.aidropshipping.metaadsexchange.automation.persistence.*;
import dev.aidropshipping.metaadsexchange.meta.application.*;
import dev.aidropshipping.metaadsexchange.meta.persistence.*;
import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.*;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;
import static org.mockito.ArgumentMatchers.*;

class CommandCenterDashboardServiceTests {
    private final UUID id=UUID.randomUUID();
    private final LocalDate from=LocalDate.of(2026,9,1),to=LocalDate.of(2026,9,2);
    private final MetaAccountService accounts=mock(MetaAccountService.class);
    private final MarketingQualityService quality=mock(MarketingQualityService.class);
    private final MetaCampaignBusinessBindingService bindings=mock(MetaCampaignBusinessBindingService.class);
    private final AutomationRecommendationRepository recommendations=mock(AutomationRecommendationRepository.class);
    private final AutomationActionExecutionRepository executions=mock(AutomationActionExecutionRepository.class);
    private final MetaCampaignRepository campaigns=mock(MetaCampaignRepository.class);
    private final MetaAdSetRepository adsets=mock(MetaAdSetRepository.class);
    private final MetaAdRepository ads=mock(MetaAdRepository.class);
    private final MetaCampaignMetricRepository insights=mock(MetaCampaignMetricRepository.class);
    private final CommandCenterDashboardService service=new CommandCenterDashboardService(accounts,quality,bindings,recommendations,executions,campaigns,adsets,ads,insights);
    private final Map<String,MetaCampaignBusinessBinding> scope=Map.of("campaign-1",new MetaCampaignBusinessBinding(MetaCampaignBusinessBinding.Status.VERIFIED,"product-1","brand-1"));
    @BeforeEach void setup() {
        when(accounts.get(id,"user")).thenReturn(MetaAccountEntity.create(MetaAccountEntity.MetaAccountCreation.builder()
                .ownerUserId("user").name("Account").metaAccountId("act_1").currency("PLN").timezone("Europe/Warsaw").encryptedAccessToken("test").build()));
        when(campaigns.findAllByAdAccountId("act_1",Pageable.unpaged())).thenReturn(Page.empty());
        when(bindings.resolve(eq(id),eq("user"),eq("act_1"),any())).thenReturn(scope);
    }
    @Test void absentQualityIsUnknownEvenWhenMetaHasSyncedRecently() {
        when(insights.findLatestSyncedAt("act_1")).thenReturn(Instant.now());
        var report=service.overview(id,"user",from,to);
        assertThat(report.qualityStatus()).isEqualTo("NO_DATA");
        assertThat(report.expectedCampaignDays()).isEqualTo(2);
        assertThat(report.spend()).isNull();
        assertThat(report.roas()).isNull();
        assertThat(report.contributionMargin()).isNull();
        assertThat(report.lastMetaDataPulledAt()).isNotNull();
    }
    @Test void completeDailyCoverageUsesActualAmountsAndDoesNotCountAdsetBreakdownsAgain() {
        var day1=snapshot(from,"100","300","30","260","150",null);
        var day2=snapshot(to,"50","100","0","90","50",null);
        var detail=snapshot(from,"100","300","30","260","150","adset-1");
        when(quality.listSnapshots(id,"user",from,to)).thenReturn(List.of(day1,day2,detail));
        var report=service.overview(id,"user",from,to);
        assertThat(report.qualityStatus()).isEqualTo("RECORDED_CAMPAIGNS");
        assertThat(report.spend()).isEqualByComparingTo("150");
        assertThat(report.totalRevenue()).isEqualByComparingTo("400");
        assertThat(report.attributedRevenue()).isEqualByComparingTo("400");
        assertThat(report.grossMargin()).isEqualByComparingTo("200");
        assertThat(report.contributionMargin()).isEqualByComparingTo("0");
        assertThat(report.refundAdjustedRoas()).isEqualByComparingTo("2.47");
        assertThat(report.currency()).isEqualTo("PLN");
        assertThat(report.observedCampaignDays()).isEqualTo(2);
    }
    @Test void missingDayDoesNotPretendToBeACompleteDateRange() {
        when(quality.listSnapshots(id,"user",from,to)).thenReturn(List.of(snapshot(from,"100","300","30","260","150",null)));
        var report=service.overview(id,"user",from,to);
        assertThat(report.qualityStatus()).isEqualTo("MISSING_DAYS");
        assertThat(report.observedCampaignDays()).isEqualTo(1);
        assertThat(report.spend()).isNull();
    }
    @Test void duplicateCampaignDayIsRejectedInsteadOfDoublingRevenue() {
        var row=snapshot(from,"100","300","30","260","150",null);
        var report=QualitySnapshotAggregate.calculate(List.of(row,row),scope,"PLN","Europe/Warsaw",from,from);
        assertThat(report.status()).isEqualTo("CONFLICTING_SCOPE");
        assertThat(report.metrics().totalRevenue()).isNull();
    }
    @Test void missingCostRemainsUnknownWithoutHidingKnownRevenue() {
        var row=snapshot(from,"100","300","30","260",null,null);
        var report=QualitySnapshotAggregate.calculate(List.of(row),scope,"PLN","Europe/Warsaw",from,from);
        assertThat(report.metrics().totalRevenue()).isEqualByComparingTo("300");
        assertThat(report.metrics().contributionMargin()).isNull();
    }
    @Test void currencyConflictDoesNotAddUnconvertedAmounts() {
        var row=snapshot(from,"100","300","30","260","150",null);
        var report=QualitySnapshotAggregate.calculate(List.of(row),scope,"EUR","Europe/Warsaw",from,from);
        assertThat(report.status()).isEqualTo("CONFLICTING_SCOPE");
        assertThat(report.metrics().totalRevenue()).isNull();
    }
    @Test void legacySnapshotsAreUnverifiedNotZeroOrAcceptedRevenue() {
        var row=MarketingQualitySnapshotEntity.create(MarketingQualitySnapshotEntity.MarketingQualitySnapshotCreation.builder()
                .ownerUserId("user").metaAccountId(id).snapshotDate(from).spend(BigDecimal.TEN).totalRevenue(BigDecimal.TEN).build());
        var report=QualitySnapshotAggregate.calculate(List.of(row),scope,"PLN","Europe/Warsaw",from,from);
        assertThat(report.status()).isEqualTo("UNVERIFIED");
        assertThat(report.unverifiedSnapshots()).isEqualTo(1);
        assertThat(report.metrics().totalRevenue()).isNull();
    }
    @Test void conflictingBusinessBindingCannotSilentlyDisappearFromCoverage() {
        var conflicting = new HashMap<>(scope);
        conflicting.put("campaign-2", new MetaCampaignBusinessBinding(MetaCampaignBusinessBinding.Status.CONFLICT,null,null));
        var report = QualitySnapshotAggregate.calculate(List.of(snapshot(from,"100","300","30","260","150",null)),
                conflicting,"PLN","Europe/Warsaw",from,from);
        assertThat(report.status()).isEqualTo("CONFLICTING_SCOPE");
        assertThat(report.metrics().totalRevenue()).isNull();
    }
    @Test void rejectsReversedRange() {
        assertThatThrownBy(()->service.overview(id,"user",to,from)).isInstanceOf(IllegalArgumentException.class);
        verifyNoInteractions(quality,recommendations,executions);
    }
    private MarketingQualitySnapshotEntity snapshot(LocalDate day,String spend,String revenue,String refunded,String net,String cost,String adset) {
        var evidence=new QualityEvidence(2,QualityEvidence.SOURCE,"PLN","Europe/Warsaw",Instant.now(),true,true,
                new BigDecimal(refunded),BigDecimal.ZERO,BigDecimal.ZERO,new BigDecimal(net),cost==null?null:new BigDecimal(cost),
                refunded.equals("0")?0L:1L,0L,null,null,null);
        return MarketingQualitySnapshotEntity.create(MarketingQualitySnapshotEntity.MarketingQualitySnapshotCreation.builder()
                .ownerUserId("user").metaAccountId(id).snapshotDate(day).metaCampaignId("campaign-1").metaAdsetId(adset)
                .productId("product-1").brandId("brand-1").qualityEvidence(evidence).spend(new BigDecimal(spend))
                .totalRevenue(new BigDecimal(revenue)).attributedRevenue(new BigDecimal(revenue)).purchases(5L).clicks(100L).impressions(10000L).build());
    }
}
