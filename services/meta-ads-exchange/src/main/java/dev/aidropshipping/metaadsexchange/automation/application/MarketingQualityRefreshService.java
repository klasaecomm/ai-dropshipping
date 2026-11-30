package dev.aidropshipping.metaadsexchange.automation.application;

import com.facebook.ads.sdk.APIException;
import lombok.RequiredArgsConstructor;
import org.springframework.data.domain.Pageable;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import dev.aidropshipping.metaadsexchange.automation.domain.QualityEvidence;
import dev.aidropshipping.metaadsexchange.meta.application.*;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaCampaignRepository;
import dev.aidropshipping.metaadsexchange.web.dto.MarketingQualitySnapshotRequest;
import java.math.BigDecimal;
import java.time.*;
import java.time.temporal.ChronoUnit;
import java.util.*;
import java.util.function.Function;
import java.util.stream.Collectors;
import static dev.aidropshipping.metaadsexchange.automation.application.QualityFinanceSourceClient.*;

@Service
@RequiredArgsConstructor
public class MarketingQualityRefreshService {
    private final MetaAccountService accounts;
    private final MetaAccountCampaignManagementService meta;
    private final MetaCampaignCacheService cache;
    private final MetaCampaignRepository campaignRepository;
    private final MetaCampaignBusinessBindingService bindings;
    private final QualityFinanceSourceClient finance;
    private final MarketingQualityService quality;
    private final MetaApiRateLimiter rateLimiter;

    /** Collect every provider response before atomically replacing a batch of verified snapshots. */
    @Transactional(propagation = Propagation.NOT_SUPPORTED)
    public Result refresh(UUID accountId, String owner, LocalDate from, LocalDate to) {
        var requests = observe(accountId, owner, from, to);
        if (requests.snapshots().isEmpty()) return new Result(0, 0, requests.unmappedCampaigns(), requests.observedAt());
        quality.ingestVerifiedBatch(accountId, owner, requests.snapshots());
        return new Result(requests.snapshots().size(), (int) requests.snapshots().stream()
                .filter(row -> row.qualityEvidence().paymentsComplete()).count(), requests.unmappedCampaigns(), requests.observedAt());
    }

    public Observation observe(UUID accountId, String owner, LocalDate from, LocalDate to) {
        return rateLimiter.withQualityReadPacing(() -> observeSources(accountId, owner, from, to));
    }

    private Observation observeSources(UUID accountId, String owner, LocalDate from, LocalDate to) {
        var account = accounts.get(accountId, owner);
        var zone = ZoneId.of(account.getTimezone());
        Currency.getInstance(account.getCurrency());
        LocalDate last = to == null ? LocalDate.now(zone) : to;
        LocalDate first = from == null ? last.minusDays(30) : from;
        if (first.isAfter(last) || ChronoUnit.DAYS.between(first,last)>30 || last.isAfter(LocalDate.now(zone)))
            throw new IllegalArgumentException("Quality refresh requires at most 31 non-future days");
        Instant observed = Instant.now();
        try {
            meta.verifyQualityAccount(accountId,owner);
            var campaigns = meta.listCampaigns(accountId,owner);
            var adsets = meta.listAdSets(accountId,owner);
            var ads = meta.listAds(accountId,owner);
            var campaignIds = unique(campaigns,MetaManagedCampaignSummary::id);
            var adsetMap = unique(adsets,MetaAdSetSummary::id);
            unique(ads,MetaAdSummary::id);
            for (var adset : adsets) if (!campaignIds.containsKey(adset.campaignId()))
                throw new IllegalArgumentException("Meta returned an ad set without its campaign; refresh again");
            for (var ad : ads) if (!adsetMap.containsKey(ad.adSetId())
                    || !Objects.equals(adsetMap.get(ad.adSetId()).campaignId(),ad.campaignId()))
                throw new IllegalArgumentException("Meta returned an ad outside its campaign hierarchy; refresh again");
            cache.upsertCampaigns(account.getMetaAccountId(),campaigns.stream().map(c->new MetaCampaignSummary(
                    c.id(),c.name(),c.objective(),c.status(),c.effectiveStatus(),c.createdTime())).toList());
            cache.upsertAdSets(account.getMetaAccountId(),adsets);
            cache.upsertAds(account.getMetaAccountId(),ads);
            var cached = campaignRepository.findAllByAdAccountId(account.getMetaAccountId(), Pageable.unpaged())
                    .getContent().stream().filter(c->campaignIds.containsKey(c.getMetaCampaignId())).toList();
            var binding = bindings.resolve(accountId,owner,account.getMetaAccountId(),cached);
            List<Campaign> catalog = new ArrayList<>();
            List<Scope> scopes = new ArrayList<>();
            for (var c : campaigns) {
                var b = binding.get(c.id());
                if (b == null || b.status() != MetaCampaignBusinessBinding.Status.VERIFIED) continue;
                // The source uses stable database identifiers, never campaign names.
                if (b.productId()!=null) UUID.fromString(b.productId());
                if (b.brandId()!=null) UUID.fromString(b.brandId());
                var children = adsets.stream().filter(a->c.id().equals(a.campaignId())).toList();
                var leaves = ads.stream().filter(a->c.id().equals(a.campaignId())).toList();
                catalog.add(new Campaign(c.id(),b.productId(),b.brandId(),children.stream().map(MetaAdSetSummary::id).toList(),
                        leaves.stream().map(a->new Ad(a.id(),a.adSetId())).toList()));
                scopes.add(new Scope(c.id(),null,null));
                children.forEach(a->scopes.add(new Scope(c.id(),a.id(),null)));
                leaves.forEach(a->scopes.add(new Scope(c.id(),a.adSetId(),a.id())));
            }
            if (catalog.isEmpty()) return new Observation(List.of(),campaigns.size(),observed);
            Map<DayScope, AdMetrics> spend = new HashMap<>();
            for (String level : List.of("campaign","adset","ad")) {
                var rows = meta.listQualityInsights(accountId,owner,level,first,last);
                for (var row : rows) {
                    var day = LocalDate.parse(row.dateStart());
                    var scope = new Scope(row.campaignId(),row.adsetId(),row.adId());
                    if (day.isBefore(first) || day.isAfter(last) || !row.dateStart().equals(row.dateStop())
                            || !account.getCurrency().equals(row.currency())
                            || !normalizeAccount(account.getMetaAccountId()).equals(normalizeAccount(row.accountId()))
                            || !validLevel(scope,level))
                        throw new IllegalArgumentException("Meta quality insights do not match the requested account and daily scope");
                    if (!campaignIds.containsKey(row.campaignId()))
                        throw new IllegalArgumentException("Meta insights refer to a campaign missing from the full hierarchy");
                    // Unmapped campaigns cannot contribute money or decisions to mapped campaigns.
                    if (!binding.containsKey(row.campaignId()) || binding.get(row.campaignId()).status()!=MetaCampaignBusinessBinding.Status.VERIFIED) continue;
                    if (!scopes.contains(scope)) throw new IllegalArgumentException("Meta insights refer to an unknown ad hierarchy");
                    if (spend.putIfAbsent(new DayScope(scope,day),new AdMetrics(decimal(row.spend()), count(row.clicks()), count(row.impressions())))!=null)
                        throw new IllegalArgumentException("Meta returned duplicate daily quality insight rows");
                }
            }
            List<MarketingQualitySnapshotRequest> snapshots = new ArrayList<>();
            Map<String,Campaign> byId = catalog.stream().collect(Collectors.toMap(Campaign::campaignId,Function.identity()));
            for (int start=0;start<scopes.size();start+=100) {
                var batch = scopes.subList(start,Math.min(start+100,scopes.size()));
                var report = finance.read(new Request(accountId,account.getCurrency(),account.getTimezone(),first,last,catalog,List.copyOf(batch)));
                if (report.asOf().isBefore(observed)) observed=report.asOf();
                for (var row : report.rows()) {
                    var c=byId.get(row.scope().campaignId());
                    var ad=spend.getOrDefault(new DayScope(row.scope(),row.day()),AdMetrics.ZERO);
                    var evidence = new QualityEvidence(2,QualityEvidence.SOURCE,account.getCurrency(),account.getTimezone(),observed,
                            true,row.paymentsComplete(),major(row.refunded(),account.getCurrency()),major(row.pendingRefund(),account.getCurrency()),
                            major(row.disputed(),account.getCurrency()),major(row.settlementNet(),account.getCurrency()),null,
                            row.refundedOrders(),row.disputedOrders(),null,null,null);
                    var revenue=major(row.gross(),account.getCurrency());
                    snapshots.add(new MarketingQualitySnapshotRequest(row.day(),c.campaignId(),row.scope().adsetId(),row.scope().adId(),
                            null,c.productId(),c.brandId(),ad.spend(),revenue,revenue,null,null,null,row.purchases(),
                            ad.clicks(),ad.impressions(),null,null,null,evidence));
                }
            }
            return new Observation(List.copyOf(snapshots),campaigns.size()-catalog.size(),observed);
        } catch (APIException exception) {
            throw new IllegalStateException("Meta quality data could not be fully refreshed");
        }
    }
    private static <T> Map<String,T> unique(List<T> rows, Function<T,String> id) {
        Map<String,T> result=new HashMap<>();
        for (T row:rows) {
            String value=id.apply(row);
            if (value==null || !value.matches("[0-9]{6,}") || result.putIfAbsent(value,row)!=null)
                throw new IllegalArgumentException("Meta returned a missing or duplicate object identifier");
        }
        return result;
    }
    private static String normalizeAccount(String value) { return value==null?"":value.replaceFirst("^act_",""); }
    private static boolean validLevel(Scope s,String level) {
        return s.campaignId()!=null && switch(level) {
            case "campaign" -> s.adsetId()==null && s.adId()==null;
            case "adset" -> s.adsetId()!=null && s.adId()==null;
            case "ad" -> s.adsetId()!=null && s.adId()!=null;
            default -> false;
        };
    }
    private static BigDecimal decimal(String value) {
        if (value==null || !value.matches("[0-9]+(\\.[0-9]+)?")) throw new IllegalArgumentException("Meta quality spend is missing or invalid");
        return new BigDecimal(value);
    }
    private static long count(String value) {
        if (value==null || !value.matches("[0-9]+")) throw new IllegalArgumentException("Meta quality count is missing or invalid");
        return Long.parseLong(value);
    }
    public record Result(int snapshots,int completePaymentSnapshots,int unmappedCampaigns,Instant observedAt) {}
    public record Observation(List<MarketingQualitySnapshotRequest> snapshots,int unmappedCampaigns,Instant observedAt) {}
    private record DayScope(Scope scope,LocalDate day) {}
    private record AdMetrics(BigDecimal spend,long clicks,long impressions) {
        static final AdMetrics ZERO=new AdMetrics(BigDecimal.ZERO,0,0);
    }
}
