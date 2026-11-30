package dev.aidropshipping.metaadsexchange.automation.application;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import dev.aidropshipping.metaadsexchange.automation.domain.QualityEvidence;
import dev.aidropshipping.metaadsexchange.automation.persistence.MarketingQualitySnapshotEntity;
import dev.aidropshipping.metaadsexchange.web.dto.MarketingQualitySnapshotRequest;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;

@Service
@RequiredArgsConstructor
public class QualityDecisionPreflight {
    private final MarketingQualityRefreshService sources;
    private final ObjectMapper mapper;

    /** A fresh timestamp in our database cannot prove that no Stripe webhook has arrived since. */
    public void verify(MarketingQualitySnapshotEntity snapshot, MarketingQualitySnapshotEntity previous) {
        var observed = sources.observe(snapshot.getMetaAccountId(), snapshot.getOwnerUserId(),
                previous == null ? snapshot.getSnapshotDate() : previous.getSnapshotDate(), snapshot.getSnapshotDate());
        requireSame(snapshot, observed.snapshots());
        if (previous != null) requireSame(previous, observed.snapshots());
    }

    private void requireSame(MarketingQualitySnapshotEntity stored, List<MarketingQualitySnapshotRequest> observed) {
        var expected = fingerprint(new Values(stored.getSnapshotDate(), stored.getMetaCampaignId(), stored.getMetaAdsetId(),stored.getMetaAdId(),
                stored.getProductId(),stored.getBrandId(), stored.getSpend(),stored.getAttributedRevenue(),stored.getTotalRevenue(),
                stored.getPurchases(),stored.getClicks(),stored.getImpressions(),stored.qualityEvidence()));
        boolean same = observed.stream().anyMatch(row -> expected.equals(fingerprint(new Values(row.snapshotDate(),row.metaCampaignId(),
                row.metaAdsetId(),row.metaAdId(),row.productId(),row.brandId(),row.spend(),row.attributedRevenue(),row.totalRevenue(),
                row.purchases(),row.clicks(),row.impressions(),row.qualityEvidence()))));
        if (!same) throw new IllegalArgumentException("Source payment or Meta data changed; refresh and evaluate the recommendation again");
    }
    private ObjectNode fingerprint(Values values) {
        if (values.evidence()==null) throw new IllegalArgumentException("Verified source evidence is required");
        ObjectNode node=mapper.valueToTree(values);
        ((ObjectNode)node.get("evidence")).remove("observedAt");
        return node;
    }
    private record Values(LocalDate day,String campaign,String adset,String ad,String product,String brand,
            BigDecimal spend,BigDecimal attributedRevenue,BigDecimal totalRevenue,Long purchases,Long clicks,Long impressions,QualityEvidence evidence) {}
}
