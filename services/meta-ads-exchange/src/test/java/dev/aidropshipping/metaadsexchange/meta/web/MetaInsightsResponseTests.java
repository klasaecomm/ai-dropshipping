package dev.aidropshipping.metaadsexchange.meta.web;

import org.junit.jupiter.api.Test;
import org.mapstruct.factory.Mappers;
import dev.aidropshipping.metaadsexchange.meta.application.MetaInsightsSummary;
import static org.assertj.core.api.Assertions.assertThat;

class MetaInsightsResponseTests {
    private final MetaResponseMapper mapper = Mappers.getMapper(MetaResponseMapper.class);

    @Test
    void preservesMetaPurchaseMetricsInsteadOfDroppingThemAtHttpBoundary() {
        var response = mapper.toResponse(new MetaInsightsSummary(
                "2026-09-08", "2026-09-08", "123456", "Campaign", "100.25",
                "1000", "800", "1.25", "50", "2.005", "100.25", "5",
                "2", "379.98", "3.7903", "3.7903", "40", "25", "8", "30", "20", "10", null, null));
        assertThat(response.spend()).isEqualTo("100.25");
        assertThat(response.purchases()).isEqualTo("2");
        assertThat(response.purchaseValue()).isEqualTo("379.98");
        assertThat(response.purchaseRoas()).isEqualTo("3.7903");
        assertThat(response.websitePurchaseRoas()).isEqualTo("3.7903");
        assertThat(response.dateStart()).isEqualTo("2026-09-08");
        assertThat(response.reach()).isEqualTo("800");
        assertThat(response.inlineLinkClicks()).isEqualTo("40");
    }

    @Test
    void missingAttributionRemainsUnknownInsteadOfBecomingZero() {
        var response = mapper.toResponse(new MetaInsightsSummary(
                "2026-09-08", "2026-09-08", "123456", "Campaign", "0",
                "0", null, null, "0", null, null, null, null, null, null, null,
                null, null, null, null, null, null, null, null));
        assertThat(response.purchases()).isNull();
        assertThat(response.purchaseValue()).isNull();
        assertThat(response.purchaseRoas()).isNull();
    }
}
