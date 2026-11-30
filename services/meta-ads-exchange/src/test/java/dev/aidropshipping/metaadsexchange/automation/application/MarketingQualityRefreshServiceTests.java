package dev.aidropshipping.metaadsexchange.automation.application;

import com.facebook.ads.sdk.APIException;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.data.domain.PageImpl;
import dev.aidropshipping.metaadsexchange.meta.application.*;
import dev.aidropshipping.metaadsexchange.meta.persistence.*;
import java.math.BigDecimal;
import java.time.*;
import java.util.*;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;
import static org.mockito.ArgumentMatchers.*;
import static dev.aidropshipping.metaadsexchange.automation.application.QualityFinanceSourceClient.*;

class MarketingQualityRefreshServiceTests {
    final MetaAccountService accounts=mock(MetaAccountService.class);
    final MetaAccountCampaignManagementService meta=mock(MetaAccountCampaignManagementService.class);
    final MetaCampaignCacheService cache=mock(MetaCampaignCacheService.class);
    final MetaCampaignRepository campaigns=mock(MetaCampaignRepository.class);
    final MetaCampaignBusinessBindingService bindings=mock(MetaCampaignBusinessBindingService.class);
    final QualityFinanceSourceClient finance=mock(QualityFinanceSourceClient.class);
    final MarketingQualityService quality=mock(MarketingQualityService.class);
    final MarketingQualityRefreshService service=new MarketingQualityRefreshService(accounts,meta,cache,campaigns,bindings,finance,quality,
            new MetaApiRateLimiter(false,30,10,Duration.ofMinutes(30),Clock.systemUTC(),new io.micrometer.core.instrument.simple.SimpleMeterRegistry()));
    final String product=UUID.randomUUID().toString(), brand=UUID.randomUUID().toString();
    final MetaAccountEntity account=MetaAccountEntity.create(MetaAccountEntity.MetaAccountCreation.builder()
            .ownerUserId("owner").name("konto").metaAccountId("act_123456").currency("PLN").timezone("Europe/Warsaw").encryptedAccessToken("test").build());
    final LocalDate day=LocalDate.now(ZoneId.of("Europe/Warsaw"));
    final MetaManagedCampaignSummary campaign=new MetaManagedCampaignSummary("100001","name","SALES","PAUSED","PAUSED",null,null,null,null,null);
    @BeforeEach void setup() throws Exception {
        when(accounts.get(account.getId(),"owner")).thenReturn(account);
        when(meta.listCampaigns(account.getId(),"owner")).thenReturn(List.of(campaign));
        when(meta.listAdSets(account.getId(),"owner")).thenReturn(List.of(new MetaAdSetSummary("200001","100001","set","PAUSED","PAUSED",null,null,null,null)));
        when(meta.listAds(account.getId(),"owner")).thenReturn(List.of(new MetaAdSummary("300001","100001","200001","ad","PAUSED","PAUSED",null,null,null,null,null,null,null,null)));
        when(campaigns.findAllByAdAccountId(eq("act_123456"),any())).thenReturn(new PageImpl<>(List.of(MetaCampaignEntity.create("act_123456",new MetaCampaignSummary("100001","name","SALES","PAUSED","PAUSED",null),Instant.now()))));
        when(bindings.resolve(eq(account.getId()),eq("owner"),eq("act_123456"),any())).thenReturn(Map.of("100001",new MetaCampaignBusinessBinding(MetaCampaignBusinessBinding.Status.VERIFIED,product,brand)));
        when(meta.listQualityInsights(eq(account.getId()),eq("owner"),anyString(),any(),any())).thenReturn(List.of());
        when(finance.read(any())).thenAnswer(i->{Request r=i.getArgument(0);var rows=new ArrayList<Row>();
            for (var scope:r.scopes()) for(var d=r.from();!d.isAfter(r.to());d=d.plusDays(1)) rows.add(new Row(scope,d,1,1,
                    new BigDecimal("10999"),new BigDecimal("1234"),BigDecimal.ZERO,BigDecimal.ZERO,new BigDecimal("9500"),1,0,0,0,0,0,0));
            return new Report(Instant.now(),rows);});
    }
    @Test void buildsAllThreeLevelsAndFull31DayGridFromActualAmounts() {
        var result=service.observe(account.getId(),"owner",null,null);
        assertThat(result.snapshots()).hasSize(93);
        assertThat(result.snapshots()).allSatisfy(row->{
            assertThat(row.totalRevenue()).isEqualByComparingTo("109.99");
            assertThat(row.qualityEvidence().refundedAmount()).isEqualByComparingTo("12.34");
            assertThat(row.qualityEvidence().settlementNet()).isEqualByComparingTo("95");
            assertThat(row.qualityEvidence().supplierCost()).isNull();assertThat(row.supportTickets()).isNull();
            assertThat(row.countryCode()).isNull();assertThat(row.qualityEvidence().adsComplete()).isTrue();});
        assertThat(result.snapshots().stream().map(r->r.snapshotDate()).distinct()).hasSize(31);
        verifyNoInteractions(quality);
    }
    @Test void independentSpendIsNotDividedFromCampaignAcrossChildren() throws Exception {
        when(meta.listQualityInsights(account.getId(),"owner","campaign",day,day)).thenReturn(List.of(insight(null,null,"120.50")));
        when(meta.listQualityInsights(account.getId(),"owner","adset",day,day)).thenReturn(List.of(insight("200001",null,"80.25")));
        when(meta.listQualityInsights(account.getId(),"owner","ad",day,day)).thenReturn(List.of(insight("200001","300001","40.10")));
        assertThat(service.observe(account.getId(),"owner",day,day).snapshots().stream().map(r->r.spend())).containsExactly(new BigDecimal("120.50"),new BigDecimal("80.25"),new BigDecimal("40.10"));
    }
    @Test void unmappedCampaignNeverGuessesByNameOrCopiesStoreRevenue() {
        when(bindings.resolve(any(),any(),any(),any())).thenReturn(Map.of("100001",MetaCampaignBusinessBinding.unmapped()));
        var result=service.refresh(account.getId(),"owner",day,day);assertThat(result.snapshots()).isZero();assertThat(result.unmappedCampaigns()).isEqualTo(1);
        verifyNoInteractions(finance,quality);
    }
    @Test void incompleteLedgerIsPreservedAsUnknownEvidence() {
        doAnswer(i->{Request r=i.getArgument(0);return new Report(Instant.now(),r.scopes().stream().map(s->new Row(s,day,1,0,BigDecimal.ZERO,BigDecimal.ZERO,BigDecimal.ZERO,BigDecimal.ZERO,null,0,0,0,0,1,0,0)).toList());}).when(finance).read(any());
        assertThat(service.observe(account.getId(),"owner",day,day).snapshots()).allSatisfy(r->assertThat(r.qualityEvidence().paymentsComplete()).isFalse());
    }
    @Test void partialProviderFailureNeverPublishesAnySnapshots() throws Exception {
        when(meta.listQualityInsights(account.getId(),"owner","ad",day,day)).thenThrow(new APIException("read failed"));
        assertThatThrownBy(()->service.refresh(account.getId(),"owner",day,day)).hasMessageContaining("fully refreshed");verifyNoInteractions(quality,finance);
    }
    @Test void sourceFailureDoesNotPublishPartialData() {
        doThrow(new IllegalStateException("unavailable")).when(finance).read(any());
        assertThatThrownBy(()->service.refresh(account.getId(),"owner",day,day)).hasMessageContaining("unavailable");verifyNoInteractions(quality);
    }
    @Test void duplicateOrForeignInsightsNeverTurnIntoZeros() throws Exception {
        when(meta.listQualityInsights(account.getId(),"owner","ad",day,day)).thenReturn(List.of(insight("200001","300001","10"),insight("200001","300001","10")));
        assertThatThrownBy(()->service.refresh(account.getId(),"owner",day,day)).hasMessageContaining("duplicate");verifyNoInteractions(quality);
        when(meta.listQualityInsights(account.getId(),"owner","ad",day,day)).thenReturn(List.of(insight("200001","399999","10")));
        assertThatThrownBy(()->service.refresh(account.getId(),"owner",day,day)).hasMessageContaining("unknown ad hierarchy");
    }
    @Test void mismatchedCurrencyAndDatesFailBeforeLedgerRead() throws Exception {
        when(meta.listQualityInsights(account.getId(),"owner","campaign",day,day)).thenReturn(List.of(new MetaQualityInsightSummary("123456","USD",day.toString(),day.toString(),"100001",null,null,"10","1","10")));
        assertThatThrownBy(()->service.refresh(account.getId(),"owner",day,day)).hasMessageContaining("requested account");verifyNoInteractions(finance,quality);
    }
    @Test void rejectsBadRangeBeforeAnyRemoteRequest() {
        assertThatThrownBy(()->service.refresh(account.getId(),"owner",day.minusDays(31),day)).hasMessageContaining("31");
        assertThatThrownBy(()->service.refresh(account.getId(),"owner",day,day.plusDays(1))).hasMessageContaining("non-future");verifyNoInteractions(meta,finance,quality);
    }
    @Test void successfulRefreshPublishesOnlyAfterEveryRead() {
        var result=service.refresh(account.getId(),"owner",day,day);assertThat(result.snapshots()).isEqualTo(3);
        var order=inOrder(meta,finance,quality);try {order.verify(meta).listQualityInsights(account.getId(),"owner","ad",day,day);}catch(APIException e){throw new RuntimeException(e);}
        order.verify(finance).read(any());order.verify(quality).ingestVerifiedBatch(eq(account.getId()),eq("owner"),any());
    }
    @Test void financeBatchesCarryTheFullCatalogAndNeverPublishAPartialRefresh() throws Exception {
        var many=new ArrayList<MetaAdSetSummary>();
        for(int i=200001;i<=200101;i++)many.add(new MetaAdSetSummary(Integer.toString(i),"100001","set","PAUSED","PAUSED",null,null,null,null));
        when(meta.listAdSets(account.getId(),"owner")).thenReturn(many);
        var count=new java.util.concurrent.atomic.AtomicInteger();
        doAnswer(invocation->{Request r=invocation.getArgument(0);
            assertThat(r.campaigns()).hasSize(1);assertThat(r.campaigns().getFirst().adsets()).hasSize(101);
            if(count.incrementAndGet()==2)throw new IllegalStateException("second batch failed");
            assertThat(r.scopes()).hasSize(100);
            return new Report(Instant.now(),r.scopes().stream().map(scope->new Row(scope,day,1,0,BigDecimal.ZERO,BigDecimal.ZERO,BigDecimal.ZERO,BigDecimal.ZERO,BigDecimal.ZERO,0,0,0,0,0,0,0)).toList());
        }).when(finance).read(any());
        assertThatThrownBy(()->service.refresh(account.getId(),"owner",day,day)).hasMessageContaining("second batch");
        assertThat(count.get()).isEqualTo(2);verifyNoInteractions(quality);
    }

    MetaQualityInsightSummary insight(String adset,String ad,String spend) {return new MetaQualityInsightSummary("123456","PLN",day.toString(),day.toString(),"100001",adset,ad,spend,"10","100");}
}
