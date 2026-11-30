package dev.aidropshipping.metaadsexchange.automation.application;

import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import dev.aidropshipping.metaadsexchange.automation.persistence.AutomationActionExecutionRepository;
import dev.aidropshipping.metaadsexchange.automation.persistence.AutomationActionExecutionStatus;
import dev.aidropshipping.metaadsexchange.automation.persistence.AutomationRecommendationRepository;
import dev.aidropshipping.metaadsexchange.automation.persistence.AutomationRecommendationStatus;
import dev.aidropshipping.metaadsexchange.automation.persistence.MarketingQualitySnapshotEntity;
import dev.aidropshipping.metaadsexchange.meta.application.MetaAccountService;
import dev.aidropshipping.metaadsexchange.meta.application.MetaCampaignBusinessBindingService;
import org.springframework.data.domain.Pageable;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAdRepository;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAdSetRepository;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAccountEntity;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaCampaignMetricRepository;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaCampaignRepository;
import dev.aidropshipping.metaadsexchange.web.dto.CommandCenterOverviewResponse;

import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.Objects;
import java.util.UUID;
import java.util.stream.Stream;

@Service
@RequiredArgsConstructor
public class CommandCenterDashboardService {

    private final MetaAccountService accountService;
    private final MarketingQualityService qualityService;
    private final MetaCampaignBusinessBindingService businessBindingService;
    private final AutomationRecommendationRepository recommendationRepository;
    private final AutomationActionExecutionRepository executionRepository;
    private final MetaCampaignRepository campaignRepository;
    private final MetaAdSetRepository adSetRepository;
    private final MetaAdRepository adRepository;
    private final MetaCampaignMetricRepository campaignMetricRepository;

    public CommandCenterOverviewResponse overview(UUID accountId, String ownerUserId, LocalDate dateFrom, LocalDate dateTo) {
        MetaAccountEntity account = accountService.get(accountId, ownerUserId);
        DateRange range = resolveDateRange(dateFrom, dateTo, AccountDay.today(account));
        List<MarketingQualitySnapshotEntity> snapshots = qualityService.listSnapshots(
                accountId,
                ownerUserId,
                range.from(),
                range.to()
        );
        var campaigns = campaignRepository.findAllByAdAccountId(account.getMetaAccountId(),Pageable.unpaged());
        var bindings = businessBindingService.resolve(accountId,ownerUserId,account.getMetaAccountId(),campaigns.getContent());
        var quality = QualitySnapshotAggregate.calculate(snapshots,bindings,account.getCurrency(),account.getTimezone(),range.from(),range.to());
        var metrics = quality.metrics();
        long pendingRecommendations = recommendationRepository
                .findAllByOwnerUserIdAndMetaAccountIdAndStatusOrderByCreatedAtDesc(
                        ownerUserId,
                        accountId,
                        AutomationRecommendationStatus.PENDING_APPROVAL
                )
                .size();
        var executions = executionRepository.findAllByOwnerUserIdAndMetaAccountIdOrderByCreatedAtDesc(ownerUserId, accountId);
        long failedExecutions = executions.stream()
                .filter(execution -> execution.getStatus() == AutomationActionExecutionStatus.FAILED)
                .count();
        SyncTimestamps syncTimestamps = syncTimestamps(account.getMetaAccountId());
        return new CommandCenterOverviewResponse(
                range.from(),
                range.to(),
                metrics.adSpend(),
                metrics.attributedRevenue(),
                metrics.totalRevenue(),
                metrics.cpa(),
                metrics.aov(),
                metrics.roas(),
                metrics.mer(),
                metrics.cvr(),
                metrics.grossMargin(),
                metrics.contributionMargin(),
                metrics.refundAdjustedRoas(),
                metrics.supportTicketsPer100Orders(),
                metrics.deliveryComplaints(),
                metrics.cashConversionCycleDays(),
                pendingRecommendations,
                failedExecutions,
                syncTimestamps.lastMetaDataPulledAt(),
                syncTimestamps.lastCampaignsPulledAt(),
                syncTimestamps.lastAdSetsPulledAt(),
                syncTimestamps.lastAdsPulledAt(),
                syncTimestamps.lastInsightsPulledAt(),
                account.getCurrency(),quality.status(),quality.observedDays(),quality.expectedDays(),quality.unverifiedSnapshots(),quality.observedAt(),
                executions.stream().filter(e -> e.getStatus() == AutomationActionExecutionStatus.UNCERTAIN).count(),
                executions.stream().filter(e -> e.getStatus() == AutomationActionExecutionStatus.EXECUTING).count()
        );
    }

    private SyncTimestamps syncTimestamps(String adAccountId) {
        Instant campaigns = campaignRepository.findLatestSyncedAt(adAccountId);
        Instant adSets = adSetRepository.findLatestSyncedAt(adAccountId);
        Instant ads = adRepository.findLatestSyncedAt(adAccountId);
        Instant insights = campaignMetricRepository.findLatestSyncedAt(adAccountId);
        Instant latest = Stream.of(campaigns, adSets, ads, insights)
                .filter(Objects::nonNull)
                .max(Instant::compareTo)
                .orElse(null);
        return new SyncTimestamps(latest, campaigns, adSets, ads, insights);
    }

    private static DateRange resolveDateRange(LocalDate dateFrom, LocalDate dateTo, LocalDate today) {
        LocalDate to = dateTo != null ? dateTo : today;
        LocalDate from = dateFrom != null ? dateFrom : to.minusDays(30);
        if (from.isAfter(to)) {
            throw new IllegalArgumentException("dateFrom must be before or equal to dateTo");
        }
        return new DateRange(from, to);
    }

    private record DateRange(LocalDate from, LocalDate to) {
    }

    private record SyncTimestamps(
            Instant lastMetaDataPulledAt,
            Instant lastCampaignsPulledAt,
            Instant lastAdSetsPulledAt,
            Instant lastAdsPulledAt,
            Instant lastInsightsPulledAt
    ) {
    }

}
