package dev.aidropshipping.metaadsexchange.automation.application;

import org.junit.jupiter.api.Test;
import dev.aidropshipping.metaadsexchange.automation.persistence.MarketingCohortEntity;
import dev.aidropshipping.metaadsexchange.automation.persistence.MarketingCohortRepository;
import dev.aidropshipping.metaadsexchange.automation.persistence.MarketingQualitySnapshotEntity;
import dev.aidropshipping.metaadsexchange.automation.persistence.MarketingQualitySnapshotRepository;
import dev.aidropshipping.metaadsexchange.meta.application.MetaAccountService;
import dev.aidropshipping.metaadsexchange.web.dto.MarketingCohortRequest;
import dev.aidropshipping.metaadsexchange.web.dto.MarketingQualitySnapshotRequest;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.Optional;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class MarketingQualityServiceTests {

    private static final UUID ACCOUNT_ID = UUID.fromString("27412a67-648b-4aaa-b12d-53d5a195810d");

    private final MetaAccountService accountService = mock(MetaAccountService.class);
    private final MarketingQualitySnapshotRepository snapshotRepository = mock(MarketingQualitySnapshotRepository.class);
    private final MarketingCohortRepository cohortRepository = mock(MarketingCohortRepository.class);
    private final MarketingQualityService service = new MarketingQualityService(
            accountService,
            snapshotRepository,
            cohortRepository,
            mock(dev.aidropshipping.metaadsexchange.meta.application.MetaCampaignBusinessBindingService.class),
            mock(dev.aidropshipping.metaadsexchange.meta.persistence.MetaCampaignRepository.class),
            mock(dev.aidropshipping.metaadsexchange.meta.persistence.MetaAdSetRepository.class),
            mock(dev.aidropshipping.metaadsexchange.meta.persistence.MetaAdRepository.class)
    );

    @Test
    void ingestSnapshotRejectsMissingRequestBeforeResolvingAccount() {
        assertThatThrownBy(() -> service.ingestSnapshot(ACCOUNT_ID, "user-1", null))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("request is required");

        verify(accountService, never()).get(any(), any());
        verify(snapshotRepository, never()).save(any());
    }

    @Test
    void ingestCohortRejectsMissingRequestBeforeResolvingAccount() {
        assertThatThrownBy(() -> service.ingestCohort(ACCOUNT_ID, "user-1", null))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("request is required");

        verify(accountService, never()).get(any(), any());
        verify(cohortRepository, never()).save(any());
    }

    @Test
    void ingestSnapshotUpdatesExistingScopeInsteadOfDuplicatingSpendAndRevenue() {
        LocalDate date = LocalDate.of(2026, 6, 20);
        MarketingQualitySnapshotEntity existing = MarketingQualitySnapshotEntity.create(
                creation(date, BigDecimal.valueOf(100), BigDecimal.valueOf(200), 4L)
        );
        when(snapshotRepository.findExistingScope(
                "user-1",
                ACCOUNT_ID,
                date,
                "campaign-1",
                "adset-1",
                null,
                "PL",
                "product-1",
                "brand-1"
        )).thenReturn(Optional.of(existing));
        when(snapshotRepository.save(any(MarketingQualitySnapshotEntity.class)))
                .thenAnswer(invocation -> invocation.getArgument(0));

        MarketingQualitySnapshotEntity updated = service.ingestSnapshot(
                ACCOUNT_ID,
                "user-1",
                request(date, BigDecimal.valueOf(150), BigDecimal.valueOf(260), 5L)
        );

        assertThat(updated.getId()).isEqualTo(existing.getId());
        assertThat(updated.getSpend()).isEqualByComparingTo("150");
        assertThat(updated.getTotalRevenue()).isEqualByComparingTo("260");
        assertThat(updated.getPurchases()).isEqualTo(5);
        verify(snapshotRepository).save(existing);
    }

    @Test
    void ingestSnapshotNormalizesCountryCodeBeforeScopeLookupAndPersistence() {
        LocalDate date = LocalDate.of(2026, 6, 20);
        when(snapshotRepository.findExistingScope(
                "user-1",
                ACCOUNT_ID,
                date,
                "campaign-1",
                "adset-1",
                null,
                "PL",
                "product-1",
                "brand-1"
        )).thenReturn(Optional.empty());
        when(snapshotRepository.save(any(MarketingQualitySnapshotEntity.class)))
                .thenAnswer(invocation -> invocation.getArgument(0));

        MarketingQualitySnapshotEntity saved = service.ingestSnapshot(
                ACCOUNT_ID,
                "user-1",
                request(date, BigDecimal.valueOf(150), BigDecimal.valueOf(260), 5L, " pl ")
        );

        assertThat(saved.getCountryCode()).isEqualTo("PL");
        verify(snapshotRepository).findExistingScope(
                "user-1",
                ACCOUNT_ID,
                date,
                "campaign-1",
                "adset-1",
                null,
                "PL",
                "product-1",
                "brand-1"
        );
    }

    @Test
    void ingestCohortUpdatesExistingScopeInsteadOfDuplicatingQualitySignals() {
        LocalDate date = LocalDate.of(2026, 6, 1);
        MarketingCohortEntity existing = MarketingCohortEntity.create(
                cohortCreation(date, 10L, 1L, 0L)
        );
        when(cohortRepository.findExistingScope(
                "user-1",
                ACCOUNT_ID,
                date,
                "campaign-1",
                "adset-1",
                "PL",
                "product-1",
                "brand-1",
                7
        )).thenReturn(Optional.of(existing));
        when(cohortRepository.save(any(MarketingCohortEntity.class)))
                .thenAnswer(invocation -> invocation.getArgument(0));

        MarketingCohortEntity updated = service.ingestCohort(
                ACCOUNT_ID,
                "user-1",
                cohortRequest(date, 12L, 2L, 1L)
        );

        assertThat(updated.getId()).isEqualTo(existing.getId());
        assertThat(updated.getOrders()).isEqualTo(12);
        assertThat(updated.getRefundedOrders()).isEqualTo(2);
        assertThat(updated.getSupportTickets()).isEqualTo(1);
        verify(cohortRepository).save(existing);
    }

    @Test
    void ingestCohortNormalizesCountryCodeBeforeScopeLookupAndPersistence() {
        LocalDate date = LocalDate.of(2026, 6, 1);
        when(cohortRepository.findExistingScope(
                "user-1",
                ACCOUNT_ID,
                date,
                "campaign-1",
                "adset-1",
                "PL",
                "product-1",
                "brand-1",
                7
        )).thenReturn(Optional.empty());
        when(cohortRepository.save(any(MarketingCohortEntity.class)))
                .thenAnswer(invocation -> invocation.getArgument(0));

        MarketingCohortEntity saved = service.ingestCohort(
                ACCOUNT_ID,
                "user-1",
                cohortRequest(date, 12L, 2L, 1L, " pl ")
        );

        assertThat(saved.getCountryCode()).isEqualTo("PL");
        verify(cohortRepository).findExistingScope(
                "user-1",
                ACCOUNT_ID,
                date,
                "campaign-1",
                "adset-1",
                "PL",
                "product-1",
                "brand-1",
                7
        );
    }

    @Test
    void ingestSnapshotRejectsInvalidRatesBeforeTheyCanInflateDecisionMetrics() {
        MarketingQualitySnapshotRequest request = new MarketingQualitySnapshotRequest(
                LocalDate.of(2026, 6, 20),
                "campaign-1",
                "adset-1",
                null,
                "PL",
                "product-1",
                "brand-1",
                BigDecimal.valueOf(100),
                BigDecimal.valueOf(260),
                BigDecimal.valueOf(300),
                BigDecimal.valueOf(0.5),
                BigDecimal.valueOf(-0.20),
                BigDecimal.ZERO,
                6L,
                100L,
                10_000L,
                0L,
                0L,
                7
        );

        assertThatThrownBy(() -> service.ingestSnapshot(ACCOUNT_ID, "user-1", request))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("refundRate must be between 0 and 1");

        verify(snapshotRepository, never()).save(any());
    }

    @Test
    void ingestSnapshotRejectsInvalidCountryCodeBeforePersistingQualitySignals() {
        assertThatThrownBy(() -> service.ingestSnapshot(
                ACCOUNT_ID,
                "user-1",
                request(LocalDate.of(2026, 6, 20), BigDecimal.valueOf(100), BigDecimal.valueOf(260), 5L, "Poland")
        ))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("countryCode must be an ISO 3166-1 alpha-2 code");

        verify(snapshotRepository, never()).save(any());
    }

    @Test
    void ingestSnapshotRejectsNegativeSpendInsteadOfSilentlyCorrectingIt() {
        assertThatThrownBy(() -> service.ingestSnapshot(
                ACCOUNT_ID,
                "user-1",
                request(LocalDate.of(2026, 6, 20), BigDecimal.valueOf(-1), BigDecimal.valueOf(260), 5L)
        ))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("spend must not be negative");

        verify(snapshotRepository, never()).save(any());
    }

    @Test
    void ingestSnapshotRejectsClicksGreaterThanImpressionsBeforeInflatingCtr() {
        MarketingQualitySnapshotRequest request = new MarketingQualitySnapshotRequest(
                LocalDate.of(2026, 6, 20),
                "campaign-1",
                "adset-1",
                null,
                "PL",
                "product-1",
                "brand-1",
                BigDecimal.valueOf(100),
                BigDecimal.valueOf(260),
                BigDecimal.valueOf(300),
                BigDecimal.valueOf(0.5),
                BigDecimal.valueOf(0.02),
                BigDecimal.ZERO,
                6L,
                101L,
                100L,
                0L,
                0L,
                7
        );

        assertThatThrownBy(() -> service.ingestSnapshot(ACCOUNT_ID, "user-1", request))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("clicks must not be greater than impressions");

        verify(snapshotRepository, never()).save(any());
    }

    @Test
    void ingestCohortRejectsRefundedOrdersGreaterThanOrders() {
        MarketingCohortRequest request = new MarketingCohortRequest(
                LocalDate.of(2026, 6, 1),
                "campaign-1",
                "adset-1",
                "PL",
                "product-1",
                "brand-1",
                7,
                2L,
                0L,
                3L,
                0L,
                0L,
                0L,
                BigDecimal.valueOf(1_200),
                BigDecimal.valueOf(600)
        );

        assertThatThrownBy(() -> service.ingestCohort(ACCOUNT_ID, "user-1", request))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("refundedOrders must not be greater than orders");

        verify(cohortRepository, never()).save(any());
    }

    @Test
    void listSnapshotsRejectsReversedDateRangeInsteadOfReturningEmptyRows() {
        assertThatThrownBy(() -> service.listSnapshots(
                ACCOUNT_ID,
                "user-1",
                LocalDate.of(2026, 6, 21),
                LocalDate.of(2026, 6, 20)
        ))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("dateFrom must be before or equal to dateTo");

        verify(snapshotRepository, never())
                .findAllByOwnerUserIdAndMetaAccountIdAndSnapshotDateBetweenOrderBySnapshotDateDesc(
                        any(),
                        any(),
                        any(),
                        any()
                );
    }

    @Test
    void listCohortsRejectsReversedDateRangeInsteadOfReturningEmptyRows() {
        assertThatThrownBy(() -> service.listCohorts(
                ACCOUNT_ID,
                "user-1",
                LocalDate.of(2026, 6, 21),
                LocalDate.of(2026, 6, 20)
        ))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("dateFrom must be before or equal to dateTo");

        verify(cohortRepository, never())
                .findAllByOwnerUserIdAndMetaAccountIdAndCohortDateBetweenOrderByCohortDateDesc(
                        any(),
                        any(),
                        any(),
                        any()
                );
    }

    private static MarketingQualitySnapshotRequest request(
            LocalDate date,
            BigDecimal spend,
            BigDecimal revenue,
            Long purchases
    ) {
        return new MarketingQualitySnapshotRequest(
                date,
                "campaign-1",
                "adset-1",
                null,
                "PL",
                "product-1",
                "brand-1",
                spend,
                revenue,
                revenue,
                BigDecimal.valueOf(0.5),
                BigDecimal.valueOf(0.02),
                BigDecimal.valueOf(0.001),
                purchases,
                100L,
                10_000L,
                1L,
                0L,
                7
        );
    }

    private static MarketingQualitySnapshotRequest request(
            LocalDate date,
            BigDecimal spend,
            BigDecimal revenue,
            Long purchases,
            String countryCode
    ) {
        return new MarketingQualitySnapshotRequest(
                date,
                "campaign-1",
                "adset-1",
                null,
                countryCode,
                "product-1",
                "brand-1",
                spend,
                revenue,
                revenue,
                BigDecimal.valueOf(0.5),
                BigDecimal.valueOf(0.02),
                BigDecimal.valueOf(0.001),
                purchases,
                100L,
                10_000L,
                1L,
                0L,
                7
        );
    }

    private static MarketingQualitySnapshotEntity.MarketingQualitySnapshotCreation creation(
            LocalDate date,
            BigDecimal spend,
            BigDecimal revenue,
            Long purchases
    ) {
        return MarketingQualitySnapshotEntity.MarketingQualitySnapshotCreation.builder()
                .ownerUserId("user-1")
                .metaAccountId(ACCOUNT_ID)
                .snapshotDate(date)
                .metaCampaignId("campaign-1")
                .metaAdsetId("adset-1")
                .countryCode("PL")
                .productId("product-1")
                .brandId("brand-1")
                .spend(spend)
                .attributedRevenue(revenue)
                .totalRevenue(revenue)
                .grossMarginRate(BigDecimal.valueOf(0.5))
                .refundRate(BigDecimal.valueOf(0.02))
                .chargebackRate(BigDecimal.valueOf(0.001))
                .purchases(purchases)
                .clicks(100L)
                .impressions(10_000L)
                .supportTickets(1L)
                .deliveryComplaints(0L)
                .cashConversionCycleDays(7)
                .build();
    }

    private static MarketingCohortRequest cohortRequest(
            LocalDate date,
            Long orders,
            Long refundedOrders,
            Long supportTickets
    ) {
        return new MarketingCohortRequest(
                date,
                "campaign-1",
                "adset-1",
                "PL",
                "product-1",
                "brand-1",
                7,
                orders,
                3L,
                refundedOrders,
                0L,
                supportTickets,
                0L,
                BigDecimal.valueOf(1_200),
                BigDecimal.valueOf(600)
        );
    }

    private static MarketingCohortRequest cohortRequest(
            LocalDate date,
            Long orders,
            Long refundedOrders,
            Long supportTickets,
            String countryCode
    ) {
        return new MarketingCohortRequest(
                date,
                "campaign-1",
                "adset-1",
                countryCode,
                "product-1",
                "brand-1",
                7,
                orders,
                3L,
                refundedOrders,
                0L,
                supportTickets,
                0L,
                BigDecimal.valueOf(1_200),
                BigDecimal.valueOf(600)
        );
    }

    private static MarketingCohortEntity.MarketingCohortCreation cohortCreation(
            LocalDate date,
            Long orders,
            Long refundedOrders,
            Long supportTickets
    ) {
        return MarketingCohortEntity.MarketingCohortCreation.builder()
                .ownerUserId("user-1")
                .metaAccountId(ACCOUNT_ID)
                .cohortDate(date)
                .metaCampaignId("campaign-1")
                .metaAdsetId("adset-1")
                .countryCode("PL")
                .productId("product-1")
                .brandId("brand-1")
                .daysSincePurchase(7)
                .orders(orders)
                .repeatOrders(3L)
                .refundedOrders(refundedOrders)
                .chargebackOrders(0L)
                .supportTickets(supportTickets)
                .deliveryComplaints(0L)
                .revenue(BigDecimal.valueOf(1_000))
                .grossMargin(BigDecimal.valueOf(500))
                .build();
    }
}
