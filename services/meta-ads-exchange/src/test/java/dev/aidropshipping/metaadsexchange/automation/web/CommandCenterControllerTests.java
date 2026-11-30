package dev.aidropshipping.metaadsexchange.automation.web;

import org.junit.jupiter.api.Test;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageImpl;
import org.springframework.data.domain.PageRequest;
import dev.aidropshipping.metaadsexchange.automation.application.CommandCenterDashboardService;
import dev.aidropshipping.metaadsexchange.automation.application.MarketingQualityService;
import dev.aidropshipping.metaadsexchange.meta.application.MetaAdSetSummary;
import dev.aidropshipping.metaadsexchange.meta.application.MetaCampaignReadModelService;
import dev.aidropshipping.metaadsexchange.meta.application.MetaManagedCampaignSummary;
import dev.aidropshipping.metaadsexchange.meta.web.MetaResponseMapper;
import dev.aidropshipping.metaadsexchange.security.AuthenticatedUser;
import dev.aidropshipping.metaadsexchange.security.CurrentUserProvider;
import dev.aidropshipping.metaadsexchange.web.dto.MetaAdSetResponse;
import dev.aidropshipping.metaadsexchange.web.dto.MetaManagedCampaignResponse;
import dev.aidropshipping.metaadsexchange.web.dto.PageResponse;

import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class CommandCenterControllerTests {

    private static final UUID ACCOUNT_ID = UUID.fromString("27412a67-648b-4aaa-b12d-53d5a195810d");

    private final CommandCenterDashboardService dashboardService = mock(CommandCenterDashboardService.class);
    private final MarketingQualityService qualityService = mock(MarketingQualityService.class);
    private final MetaCampaignReadModelService campaignReadModelService = mock(MetaCampaignReadModelService.class);
    private final CurrentUserProvider currentUserProvider = mock(CurrentUserProvider.class);
    private final CommandCenterResponseMapper commandCenterMapper = mock(CommandCenterResponseMapper.class);
    private final MetaResponseMapper metaMapper = mock(MetaResponseMapper.class);
    private final CommandCenterController controller = new CommandCenterController(
            dashboardService,
            qualityService,
            campaignReadModelService,
            currentUserProvider,
            commandCenterMapper,
            metaMapper
    );

    @Test
    void campaignsReadsFromSyncedReadModel() {
        when(currentUserProvider.currentUser()).thenReturn(new AuthenticatedUser("user-1"));
        List<MetaManagedCampaignSummary> summaries = List.of(new MetaManagedCampaignSummary(
                "campaign-1",
                "Campaign",
                "OUTCOME_TRAFFIC",
                "PAUSED",
                "PAUSED",
                null,
                null,
                null,
                null,
                "2026-06-22T18:00:00Z"
        ));
        List<MetaManagedCampaignResponse> responses = List.of(new MetaManagedCampaignResponse(
                "campaign-1",
                "Campaign",
                "OUTCOME_TRAFFIC",
                "PAUSED",
                "PAUSED",
                null,
                null,
                null,
                null,
                "2026-06-22T18:00:00Z",
                dev.aidropshipping.metaadsexchange.meta.application.MetaCampaignBusinessBinding.unmapped()
        ));
        when(campaignReadModelService.listCampaigns(ACCOUNT_ID, "user-1", null, null, null, PageRequest.of(0, 20,
                org.springframework.data.domain.Sort.by(org.springframework.data.domain.Sort.Direction.DESC, "lastSyncedAt"))))
                .thenReturn(new PageImpl<>(summaries, PageRequest.of(0, 20), 30));
        when(metaMapper.toManagedCampaignResponses(summaries)).thenReturn(responses);

        PageResponse<MetaManagedCampaignResponse> body = controller.campaigns(ACCOUNT_ID, 0, 20, null, null, null).getBody();

        assertThat(body).isNotNull();
        assertThat(body.items()).isEqualTo(responses);
        assertThat(body.page()).isZero();
        assertThat(body.size()).isEqualTo(20);
        assertThat(body.totalElements()).isEqualTo(30);
        assertThat(body.last()).isFalse();
        verify(campaignReadModelService).listCampaigns(ACCOUNT_ID, "user-1", null, null, null, PageRequest.of(0, 20,
                org.springframework.data.domain.Sort.by(org.springframework.data.domain.Sort.Direction.DESC, "lastSyncedAt")));
    }

    @Test
    void adsetsReadsFromSyncedReadModel() {
        when(currentUserProvider.currentUser()).thenReturn(new AuthenticatedUser("user-1"));
        List<MetaAdSetSummary> summaries = List.of(new MetaAdSetSummary(
                "adset-1",
                "campaign-1",
                "Ad set",
                "PAUSED",
                "PAUSED",
                "500",
                null,
                null,
                null
        ));
        List<MetaAdSetResponse> responses = List.of(new MetaAdSetResponse(
                "adset-1",
                "campaign-1",
                "Ad set",
                "PAUSED",
                "PAUSED",
                "500",
                null,
                null,
                null
        ));
        when(campaignReadModelService.listAdSets(ACCOUNT_ID, "user-1", null, null, null, null, PageRequest.of(1, 10,
                org.springframework.data.domain.Sort.by(org.springframework.data.domain.Sort.Direction.DESC, "lastSyncedAt"))))
                .thenReturn(new PageImpl<>(summaries, PageRequest.of(1, 10), 11));
        when(metaMapper.toAdSetResponses(summaries)).thenReturn(responses);

        PageResponse<MetaAdSetResponse> body = controller.adsets(ACCOUNT_ID, 1, 10, null, null, null, null).getBody();

        assertThat(body).isNotNull();
        assertThat(body.items()).isEqualTo(responses);
        assertThat(body.page()).isOne();
        assertThat(body.size()).isEqualTo(10);
        assertThat(body.totalElements()).isEqualTo(11);
        assertThat(body.last()).isTrue();
        verify(campaignReadModelService).listAdSets(ACCOUNT_ID, "user-1", null, null, null, null, PageRequest.of(1, 10,
                org.springframework.data.domain.Sort.by(org.springframework.data.domain.Sort.Direction.DESC, "lastSyncedAt")));
    }

    @Test
    void campaignsForwardsFiltersToReadModel() {
        when(currentUserProvider.currentUser()).thenReturn(new AuthenticatedUser("user-1"));
        when(campaignReadModelService.listCampaigns(ACCOUNT_ID, "user-1", "stabilizator", "PAUSED", "ACTIVE", PageRequest.of(0, 20,
                org.springframework.data.domain.Sort.by(org.springframework.data.domain.Sort.Direction.DESC, "lastSyncedAt"))))
                .thenReturn(Page.empty(PageRequest.of(0, 20)));
        when(metaMapper.toManagedCampaignResponses(List.of())).thenReturn(List.of());

        PageResponse<MetaManagedCampaignResponse> body = controller.campaigns(
                ACCOUNT_ID,
                0,
                20,
                "stabilizator",
                "PAUSED",
                "ACTIVE"
        ).getBody();

        assertThat(body).isNotNull();
        assertThat(body.items()).isEmpty();
        verify(campaignReadModelService).listCampaigns(ACCOUNT_ID, "user-1", "stabilizator", "PAUSED", "ACTIVE", PageRequest.of(0, 20,
                org.springframework.data.domain.Sort.by(org.springframework.data.domain.Sort.Direction.DESC, "lastSyncedAt")));
    }
}
