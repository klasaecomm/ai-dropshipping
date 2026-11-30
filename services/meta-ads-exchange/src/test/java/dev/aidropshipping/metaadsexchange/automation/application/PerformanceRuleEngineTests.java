package dev.aidropshipping.metaadsexchange.automation.application;

import org.junit.jupiter.api.Test;
import dev.aidropshipping.metaadsexchange.automation.domain.MarketingMetrics;
import dev.aidropshipping.metaadsexchange.automation.domain.PerformanceSnapshot;
import dev.aidropshipping.metaadsexchange.automation.domain.RuleAction;
import dev.aidropshipping.metaadsexchange.automation.domain.RuleRecommendation;
import dev.aidropshipping.metaadsexchange.automation.domain.RuleThresholds;

import java.math.BigDecimal;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class PerformanceRuleEngineTests {

    private final PerformanceRuleEngine ruleEngine = new PerformanceRuleEngine();

    @Test
    void recommendsScalingWinnerWhenRoasAndContributionMarginAreHealthy() {
        List<RuleRecommendation> recommendations = ruleEngine.evaluate(
                new PerformanceSnapshot("adset-1", "campaign-1", "PL", "creative-1", metrics(100, 350, 400, 20), null),
                RuleThresholds.defaults()
        );

        assertThat(recommendations)
                .extracting(RuleRecommendation::action)
                .contains(RuleAction.SCALE_WINNER);
    }

    @Test
    void rejectsMissingSnapshotWithClearValidationError() {
        assertThatThrownBy(() -> ruleEngine.evaluate(null, RuleThresholds.defaults()))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("snapshot is required");
    }

    @Test
    void rejectsMissingCurrentMetricsWithClearValidationError() {
        assertThatThrownBy(() -> ruleEngine.evaluate(
                new PerformanceSnapshot("adset-1", "campaign-1", "PL", "creative-1", null, null),
                RuleThresholds.defaults()
        ))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("snapshot.current is required");
    }

    @Test
    void partialThresholdsUseDefaultsForMissingValues() {
        RuleThresholds partialThresholds = new RuleThresholds(
                null,
                null,
                null,
                null,
                null,
                null,
                null,
                null,
                BigDecimal.valueOf(3.0),
                null,
                null,
                null,
                null,
                null
        );

        List<RuleRecommendation> recommendations = ruleEngine.evaluate(
                new PerformanceSnapshot("adset-1", "campaign-1", "PL", "creative-1", metrics(100, 350, 400, 20), null),
                partialThresholds
        );

        assertThat(partialThresholds.minCtr()).isEqualByComparingTo(RuleThresholds.defaults().minCtr());
        assertThat(partialThresholds.maxDeliveryComplaints()).isEqualTo(RuleThresholds.defaults().maxDeliveryComplaints());
        assertThat(partialThresholds.maxCashConversionCycleDays())
                .isEqualTo(RuleThresholds.defaults().maxCashConversionCycleDays());
        assertThat(partialThresholds.minPurchasesForScaling()).isEqualTo(RuleThresholds.defaults().minPurchasesForScaling());
        assertThat(recommendations)
                .extracting(RuleRecommendation::action)
                .contains(RuleAction.SCALE_WINNER);
    }

    @Test
    void doesNotScaleWinnerWhenOrderQualityIsBad() {
        MarketingMetrics metrics = scenarioMetrics(
                BigDecimal.valueOf(100),
                BigDecimal.valueOf(350),
                BigDecimal.valueOf(400),
                BigDecimal.valueOf(0.5),
                BigDecimal.valueOf(0.02),
                BigDecimal.valueOf(0.002),
                4,
                100,
                10_000,
                10,
                3,
                30
        );

        List<RuleRecommendation> recommendations = ruleEngine.evaluate(
                new PerformanceSnapshot("adset-1", "campaign-1", "PL", "creative-1", metrics, null),
                RuleThresholds.defaults()
        );

        assertThat(recommendations)
                .extracting(RuleRecommendation::action)
                .doesNotContain(RuleAction.SCALE_WINNER);
    }

    @Test
    void doesNotScaleWinnerOnlyBecauseMetaRoasIsGoodWhenAnyBusinessQualitySignalIsBad() {
        List<MarketingMetrics> riskyMetrics = List.of(
                healthyWinnerMetrics().withRefundRate(0.09),
                healthyWinnerMetrics().withChargebackRate(0.02),
                healthyWinnerMetrics().withSupportTickets(4),
                healthyWinnerMetrics().withDeliveryComplaints(1),
                healthyWinnerMetrics().withCashConversionCycleDays(30)
        ).stream().map(TestMetrics::toMarketingMetrics).toList();

        for (MarketingMetrics metrics : riskyMetrics) {
            List<RuleRecommendation> recommendations = ruleEngine.evaluate(
                    new PerformanceSnapshot("adset-1", "campaign-1", "PL", "ad-1", metrics, null),
                    RuleThresholds.defaults()
            );

            assertThat(metrics.roas()).isGreaterThanOrEqualTo(RuleThresholds.defaults().scaleRoas());
            assertThat(recommendations)
                    .extracting(RuleRecommendation::action)
                    .doesNotContain(RuleAction.SCALE_WINNER);
        }
    }

    @Test
    void doesNotScaleWinnerWhenRefundAdjustedRoasFallsBelowScalingThreshold() {
        MarketingMetrics metrics = scenarioMetrics(
                BigDecimal.valueOf(100),
                BigDecimal.valueOf(260),
                BigDecimal.valueOf(500),
                BigDecimal.valueOf(0.50),
                BigDecimal.valueOf(0.07),
                BigDecimal.ZERO,
                20,
                200,
                10_000,
                0,
                0,
                7
        );

        List<RuleRecommendation> recommendations = ruleEngine.evaluate(
                new PerformanceSnapshot("adset-1", "campaign-1", "PL", "ad-1", metrics, null),
                RuleThresholds.defaults()
        );

        assertThat(metrics.roas()).isGreaterThanOrEqualTo(RuleThresholds.defaults().scaleRoas());
        assertThat(metrics.refundAdjustedRoas()).isLessThan(RuleThresholds.defaults().scaleRoas());
        assertThat(metrics.refundRate()).isLessThan(RuleThresholds.defaults().maxRefundRate());
        assertThat(recommendations)
                .extracting(RuleRecommendation::action)
                .doesNotContain(RuleAction.SCALE_WINNER);
    }

    @Test
    void doesNotScaleWinnerWhenCtrIsBelowMinimumEvenIfRoasAndMarginAreHealthy() {
        MarketingMetrics lowCtrMetrics = healthyWinnerMetrics()
                .withClicks(50)
                .withImpressions(10_000)
                .toMarketingMetrics();

        List<RuleRecommendation> recommendations = ruleEngine.evaluate(
                new PerformanceSnapshot("adset-1", "campaign-1", "PL", "ad-1", lowCtrMetrics, null),
                RuleThresholds.defaults()
        );

        assertThat(lowCtrMetrics.ctr()).isLessThan(RuleThresholds.defaults().minCtr());
        assertThat(recommendations)
                .extracting(RuleRecommendation::action)
                .doesNotContain(RuleAction.SCALE_WINNER);
    }

    @Test
    void doesNotScaleWinnerWithoutPurchasesEvenIfRevenueImportLooksHealthy() {
        MarketingMetrics noPurchaseMetrics = healthyWinnerMetrics()
                .withPurchases(0)
                .toMarketingMetrics();

        List<RuleRecommendation> recommendations = ruleEngine.evaluate(
                new PerformanceSnapshot("adset-1", "campaign-1", "PL", "ad-1", noPurchaseMetrics, null),
                RuleThresholds.defaults()
        );

        assertThat(noPurchaseMetrics.roas()).isGreaterThanOrEqualTo(RuleThresholds.defaults().scaleRoas());
        assertThat(recommendations)
                .extracting(RuleRecommendation::action)
                .doesNotContain(RuleAction.SCALE_WINNER);
    }

    @Test
    void doesNotScaleWinnerFromTinyPurchaseVolumeEvenWhenRoasLooksGreat() {
        MarketingMetrics onePurchaseMetrics = healthyWinnerMetrics()
                .withPurchases(1)
                .toMarketingMetrics();

        List<RuleRecommendation> recommendations = ruleEngine.evaluate(
                new PerformanceSnapshot("adset-1", "campaign-1", "PL", "ad-1", onePurchaseMetrics, null),
                RuleThresholds.defaults()
        );

        assertThat(onePurchaseMetrics.roas()).isGreaterThanOrEqualTo(RuleThresholds.defaults().scaleRoas());
        assertThat(RuleThresholds.defaults().minPurchasesForScaling()).isGreaterThan(1L);
        assertThat(recommendations)
                .extracting(RuleRecommendation::action)
                .doesNotContain(RuleAction.SCALE_WINNER);
    }

    @Test
    void spendGuardBlocksScalingEvenWhenRoasAndOrderQualityAreHealthy() {
        MarketingMetrics highSpendWinnerMetrics = scenarioMetrics(
                BigDecimal.valueOf(1_000),
                BigDecimal.valueOf(4_000),
                BigDecimal.valueOf(5_000),
                BigDecimal.valueOf(0.5),
                BigDecimal.valueOf(0.02),
                BigDecimal.valueOf(0.002),
                20,
                400,
                20_000,
                0,
                0,
                7
        );

        List<RuleRecommendation> recommendations = ruleEngine.evaluate(
                new PerformanceSnapshot("adset-1", "campaign-1", "PL", "ad-1", highSpendWinnerMetrics, null),
                RuleThresholds.defaults()
        );

        assertThat(highSpendWinnerMetrics.roas()).isGreaterThanOrEqualTo(RuleThresholds.defaults().scaleRoas());
        assertThat(recommendations)
                .extracting(RuleRecommendation::action)
                .contains(RuleAction.STOP_LOSS)
                .doesNotContain(RuleAction.SCALE_WINNER);
    }

    @Test
    void doesNotPauseAdSetOnlyBecauseMetaRoasIsLowWhenMerAndContributionMarginAreHealthy() {
        MarketingMetrics attributionGapMetrics = scenarioMetrics(
                BigDecimal.valueOf(100),
                BigDecimal.ZERO,
                BigDecimal.valueOf(500),
                BigDecimal.valueOf(0.5),
                BigDecimal.valueOf(0.02),
                BigDecimal.valueOf(0.002),
                10,
                200,
                10_000,
                0,
                0,
                7
        );

        List<RuleRecommendation> recommendations = ruleEngine.evaluate(
                new PerformanceSnapshot("adset-1", "campaign-1", "PL", "ad-1", attributionGapMetrics, null),
                RuleThresholds.defaults()
        );

        assertThat(attributionGapMetrics.roas()).isLessThan(RuleThresholds.defaults().minRoas());
        assertThat(attributionGapMetrics.mer()).isGreaterThanOrEqualTo(RuleThresholds.defaults().minRoas());
        assertThat(attributionGapMetrics.contributionMargin()).isPositive();
        assertThat(recommendations)
                .extracting(RuleRecommendation::action)
                .doesNotContain(RuleAction.PAUSE_AD_SET);
    }

    @Test
    void pausesAdSetWhenBothMetaRoasAndMerAreBelowThreshold() {
        MarketingMetrics weakBlendedMetrics = scenarioMetrics(
                BigDecimal.valueOf(100),
                BigDecimal.valueOf(50),
                BigDecimal.valueOf(80),
                BigDecimal.valueOf(0.5),
                BigDecimal.ZERO,
                BigDecimal.ZERO,
                2,
                200,
                10_000,
                0,
                0,
                7
        );

        List<RuleRecommendation> recommendations = ruleEngine.evaluate(
                new PerformanceSnapshot("adset-1", "campaign-1", "PL", "ad-1", weakBlendedMetrics, null),
                RuleThresholds.defaults()
        );

        assertThat(weakBlendedMetrics.roas()).isLessThan(RuleThresholds.defaults().minRoas());
        assertThat(weakBlendedMetrics.mer()).isLessThan(RuleThresholds.defaults().minRoas());
        assertThat(recommendations)
                .extracting(RuleRecommendation::action)
                .contains(RuleAction.PAUSE_AD_SET);
    }

    @Test
    void killRuleSuppressesSofterBudgetCutForSameSnapshot() {
        MarketingMetrics weakAndExpensiveMetrics = scenarioMetrics(
                BigDecimal.valueOf(200),
                BigDecimal.valueOf(50),
                BigDecimal.valueOf(100),
                BigDecimal.valueOf(0.3),
                BigDecimal.ZERO,
                BigDecimal.ZERO,
                1,
                200,
                10_000,
                0,
                0,
                7
        );

        List<RuleRecommendation> recommendations = ruleEngine.evaluate(
                new PerformanceSnapshot("adset-1", "campaign-1", "PL", "ad-1", weakAndExpensiveMetrics, null),
                RuleThresholds.defaults()
        );

        assertThat(weakAndExpensiveMetrics.cpa()).isGreaterThan(RuleThresholds.defaults().maxCpa());
        assertThat(recommendations)
                .extracting(RuleRecommendation::action)
                .contains(RuleAction.PAUSE_AD_SET)
                .doesNotContain(RuleAction.CUT_BUDGET);
    }

    @Test
    void spendGuardSuppressesSofterBudgetCutForSameSnapshot() {
        MarketingMetrics highSpendExpensiveMetrics = scenarioMetrics(
                BigDecimal.valueOf(1_000),
                BigDecimal.valueOf(900),
                BigDecimal.valueOf(2_500),
                BigDecimal.valueOf(0.5),
                BigDecimal.ZERO,
                BigDecimal.ZERO,
                10,
                300,
                20_000,
                0,
                0,
                7
        );

        List<RuleRecommendation> recommendations = ruleEngine.evaluate(
                new PerformanceSnapshot("adset-1", "campaign-1", "PL", "ad-1", highSpendExpensiveMetrics, null),
                RuleThresholds.defaults()
        );

        assertThat(highSpendExpensiveMetrics.cpa()).isGreaterThan(RuleThresholds.defaults().maxCpa());
        assertThat(recommendations)
                .extracting(RuleRecommendation::action)
                .contains(RuleAction.STOP_LOSS)
                .doesNotContain(RuleAction.CUT_BUDGET);
    }

    @Test
    void recommendsPausingAdSetOnEmergencyStopLossWithoutPurchases() {
        List<RuleRecommendation> recommendations = ruleEngine.evaluate(
                new PerformanceSnapshot("adset-1", "campaign-1", "PL", "creative-1", metrics(350, 0, 0, 0), null),
                RuleThresholds.defaults()
        );

        assertThat(recommendations)
                .extracting(RuleRecommendation::action)
                .contains(RuleAction.PAUSE_AD_SET);
    }

    @Test
    void detectsCreativeFatigueWhenCtrDrops() {
        MarketingMetrics previous = metricsWithTraffic(100, 300, 400, 3, 100, 5_000);
        MarketingMetrics current = metricsWithTraffic(100, 300, 400, 3, 50, 5_000);

        List<RuleRecommendation> recommendations = ruleEngine.evaluate(
                new PerformanceSnapshot("adset-1", "campaign-1", "PL", "creative-1", current, previous),
                RuleThresholds.defaults()
        );

        assertThat(recommendations)
                .extracting(RuleRecommendation::action)
                .contains(RuleAction.ROTATE_CREATIVE);
    }

    @Test
    void detectsCreativeFatigueWhenRoasDropsEvenIfCtrIsStable() {
        MarketingMetrics previous = metricsWithTraffic(100, 400, 500, 5, 100, 5_000);
        MarketingMetrics current = metricsWithTraffic(100, 200, 300, 3, 100, 5_000);

        List<RuleRecommendation> recommendations = ruleEngine.evaluate(
                new PerformanceSnapshot("adset-1", "campaign-1", "PL", "creative-1", current, previous),
                RuleThresholds.defaults()
        );

        assertThat(recommendations)
                .extracting(RuleRecommendation::action)
                .contains(RuleAction.ROTATE_CREATIVE);
    }

    // Synthetic scenario amounts are explicitly supplied to the new financial contract.
    private static MarketingMetrics scenarioMetrics(BigDecimal spend, BigDecimal attributedRevenue, BigDecimal totalRevenue,
            BigDecimal marginRate, BigDecimal refundRate, BigDecimal chargebackRate, long purchases, long clicks, long impressions,
            long tickets, long complaints, int cycle) {
        var refund = attributedRevenue.multiply(refundRate);
        var net = totalRevenue.subtract(refund).subtract(totalRevenue.multiply(chargebackRate));
        var cost = totalRevenue.multiply(BigDecimal.ONE.subtract(marginRate));
        var evidence = new dev.aidropshipping.metaadsexchange.automation.domain.QualityEvidence(2,"STRIPE_UTM_LEDGER","PLN","Europe/Warsaw",
                java.time.Instant.now(),true,true,refund,BigDecimal.ZERO,BigDecimal.ZERO,net,cost,
                Math.round(purchases*refundRate.doubleValue()),Math.round(purchases*chargebackRate.doubleValue()),tickets,complaints,cycle);
        return new MarketingMetrics(spend,attributedRevenue,totalRevenue,marginRate,refundRate,chargebackRate,purchases,clicks,impressions,
                tickets,complaints,cycle,evidence);
    }

    private static MarketingMetrics metrics(double spend, double attributedRevenue, double totalRevenue, long purchases) {
        return metricsWithTraffic(spend, attributedRevenue, totalRevenue, purchases, 100, 10_000);
    }

    private static MarketingMetrics metricsWithTraffic(
            double spend,
            double attributedRevenue,
            double totalRevenue,
            long purchases,
            long clicks,
            long impressions
    ) {
        return scenarioMetrics(
                BigDecimal.valueOf(spend),
                BigDecimal.valueOf(attributedRevenue),
                BigDecimal.valueOf(totalRevenue),
                BigDecimal.valueOf(0.5),
                BigDecimal.valueOf(0.02),
                BigDecimal.valueOf(0.002),
                purchases,
                clicks,
                impressions,
                0,
                0,
                14
        );
    }

    private static TestMetrics healthyWinnerMetrics() {
        return new TestMetrics(100, 350, 500, 0.50, 0.02, 0.002, 20, 200, 10_000, 0, 0, 7);
    }

    private record TestMetrics(
            double spend,
            double attributedRevenue,
            double totalRevenue,
            double grossMarginRate,
            double refundRate,
            double chargebackRate,
            long purchases,
            long clicks,
            long impressions,
            long supportTickets,
            long deliveryComplaints,
            int cashConversionCycleDays
    ) {

        TestMetrics withRefundRate(double value) {
            return new TestMetrics(spend, attributedRevenue, totalRevenue, grossMarginRate, value, chargebackRate,
                    purchases, clicks, impressions, supportTickets, deliveryComplaints, cashConversionCycleDays);
        }

        TestMetrics withChargebackRate(double value) {
            return new TestMetrics(spend, attributedRevenue, totalRevenue, grossMarginRate, refundRate, value,
                    purchases, clicks, impressions, supportTickets, deliveryComplaints, cashConversionCycleDays);
        }

        TestMetrics withSupportTickets(long value) {
            return new TestMetrics(spend, attributedRevenue, totalRevenue, grossMarginRate, refundRate, chargebackRate,
                    purchases, clicks, impressions, value, deliveryComplaints, cashConversionCycleDays);
        }

        TestMetrics withDeliveryComplaints(long value) {
            return new TestMetrics(spend, attributedRevenue, totalRevenue, grossMarginRate, refundRate, chargebackRate,
                    purchases, clicks, impressions, supportTickets, value, cashConversionCycleDays);
        }

        TestMetrics withPurchases(long value) {
            return new TestMetrics(spend, attributedRevenue, totalRevenue, grossMarginRate, refundRate, chargebackRate,
                    value, clicks, impressions, supportTickets, deliveryComplaints, cashConversionCycleDays);
        }

        TestMetrics withClicks(long value) {
            return new TestMetrics(spend, attributedRevenue, totalRevenue, grossMarginRate, refundRate, chargebackRate,
                    purchases, value, impressions, supportTickets, deliveryComplaints, cashConversionCycleDays);
        }

        TestMetrics withImpressions(long value) {
            return new TestMetrics(spend, attributedRevenue, totalRevenue, grossMarginRate, refundRate, chargebackRate,
                    purchases, clicks, value, supportTickets, deliveryComplaints, cashConversionCycleDays);
        }

        TestMetrics withCashConversionCycleDays(int value) {
            return new TestMetrics(spend, attributedRevenue, totalRevenue, grossMarginRate, refundRate, chargebackRate,
                    purchases, clicks, impressions, supportTickets, deliveryComplaints, value);
        }

        MarketingMetrics toMarketingMetrics() {
            return scenarioMetrics(
                    BigDecimal.valueOf(spend),
                    BigDecimal.valueOf(attributedRevenue),
                    BigDecimal.valueOf(totalRevenue),
                    BigDecimal.valueOf(grossMarginRate),
                    BigDecimal.valueOf(refundRate),
                    BigDecimal.valueOf(chargebackRate),
                    purchases,
                    clicks,
                    impressions,
                    supportTickets,
                    deliveryComplaints,
                    cashConversionCycleDays
            );
        }
    }
}
