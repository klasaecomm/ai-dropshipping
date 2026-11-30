package dev.aidropshipping.metaadsexchange.meta.application;

import com.facebook.ads.sdk.APIException;
import com.fasterxml.jackson.databind.ObjectMapper;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import dev.aidropshipping.metaadsexchange.automation.domain.CampaignPreset;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAccountEntity;
import dev.aidropshipping.metaadsexchange.web.dto.MetaAdAppendRequest;
import dev.aidropshipping.metaadsexchange.web.dto.MetaAdSetCreateRequest;
import dev.aidropshipping.metaadsexchange.web.dto.MetaAdSetManagementUpdateRequest;
import dev.aidropshipping.metaadsexchange.web.dto.MetaFullLaunchAdSetRequest;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;

/**
 * Nowy zestaw reklam w istniejącej kampanii — poza pełnym startem.
 * Zestaw powstaje tak samo jak przy starcie (te same domyślne: cel optymalizacji z celu
 * kampanii, piksel konta jako obiekt promowany, strategia stawek), a reklamy dokłada się
 * pojedynczo drogą {@link MetaAdAppendService}. Padnięcie jednej reklamy nie cofa zestawu
 * ani pozostałych reklam — wynik niesie listę porażek z powodem.
 */
@Service
@Slf4j
@RequiredArgsConstructor
public class MetaAdSetAppendService {

    private final MetaAccountService accountService;
    private final MetaAccountCampaignManagementService managementService;
    private final MetaFullLaunchService fullLaunchService;
    private final MetaAdAppendService adAppendService;
    private final MetaCampaignCacheService campaignCacheService;
    private final ObjectMapper objectMapper;
    private final MetaPagePromotionService pagePromotion;

    public record Result(MetaAdSetSummary adSet, List<MetaAdSummary> ads, List<AdFailure> failures) {
    }

    public record AdFailure(String name, String message) {
    }

    public Result create(UUID accountId, String ownerUserId, String campaignId, MetaAdSetCreateRequest request)
            throws APIException {
        if (request == null) throw new IllegalArgumentException("request is required");
        String name = requireText(request.name(), "name");
        List<String> countries = countries(request.countries());
        List<String> audiences = audienceIds(request.audienceIds());
        if (request.dailyBudget() == null || request.dailyBudget() <= 0)
            throw new IllegalArgumentException("dailyBudget must be greater than 0");
        String status = status(request.status());
        // Strona marki zestawu: wszystkie reklamy zestawu idą z niej; reklama nie może wskazać innej.
        String pageId = MetaCreativeRequestValidator.pageId(request.pageId(), "pageId");
        List<MetaAdAppendRequest> requestedAds = request.ads() == null ? List.of() : request.ads();
        if (pageId != null) for (MetaAdAppendRequest ad : requestedAds) {
            String own = ad == null || ad.creative() == null ? null : MetaCreativeRequestValidator.pageId(ad.creative().pageId(), "ads.creative.pageId");
            if (own != null && !own.equals(pageId))
                throw new IllegalArgumentException("Reklamy zestawu idą z jednej Strony — reklama „" + ad.name() + "” wskazuje inną Stronę niż zestaw.");
        }

        MetaAccountEntity account = accountService.getForRemoteCall(accountId, ownerUserId);
        MetaManagedCampaignSummary campaign = managementService.getCampaign(accountId, ownerUserId, campaignId);
        CampaignPreset preset = presetFor(campaign.objective());
        boolean explicitPromotedObject = hasText(request.promotedObjectJson());
        MetaLaunchAdSetDefaults.validateSalesPromotedObject(account, preset, explicitPromotedObject);
        // Jak przy pełnym starcie: Strona, z której mają iść reklamy, musi być dostępna do reklam dla tego konta i tokena —
        // sprawdzone przed utworzeniem zestawu, żeby nie zostawić pustego zestawu po odmowie Meta.
        if (pageId != null) pagePromotion.requireEligible(account, pageId);

        var adSetRequest = new MetaFullLaunchAdSetRequest(
                name,
                request.dailyBudget(),
                null,
                request.optimizationGoal(),
                targetingJson(countries, audiences),
                request.promotedObjectJson(),
                request.placement());
        Map<String, String> created = fullLaunchService.createAdSets(account, campaign.id(), preset, List.of(adSetRequest));
        String adSetId = created.get(name);
        if (!hasText(adSetId)) throw new IllegalStateException("Meta nie zwróciła identyfikatora nowego zestawu.");
        log.info("Meta ad set appended accountId={} metaAccountId={} campaignId={} adSetId={} countries={} preset={} pageId={}",
                account.getId(), account.getMetaAccountId(), campaign.id(), adSetId, countries, preset,
                MetaCreativeSpecFactory.effectivePageId(account, pageId));
        MetaAdSetSummary adSet = managementService.getAdSet(accountId, ownerUserId, adSetId);
        campaignCacheService.upsertAdSets(account.getMetaAccountId(), List.of(adSet));

        List<MetaAdSummary> ads = new ArrayList<>();
        List<AdFailure> failures = new ArrayList<>();
        for (MetaAdAppendRequest ad : requestedAds) {
            var creative = pageId != null && ad.creative() != null ? ad.creative().withPageId(pageId) : ad.creative();
            MetaAdAppendRequest effective = new MetaAdAppendRequest(ad.name(), hasText(ad.status()) ? ad.status() : status, ad.productId(), creative);
            try {
                ads.add(adAppendService.append(accountId, ownerUserId, adSetId, effective));
            } catch (APIException | RuntimeException exception) {
                log.warn("Meta ad append failed in new ad set accountId={} adSetId={} ad={} reason={}",
                        account.getId(), adSetId, ad.name(), exception.getMessage());
                failures.add(new AdFailure(ad.name(), exception.getMessage() != null
                        ? exception.getMessage() : exception.getClass().getSimpleName()));
            }
        }

        if (status.equals("ACTIVE")) {
            adSet = managementService.updateAdSet(accountId, ownerUserId, adSetId,
                    new MetaAdSetManagementUpdateRequest(null, "ACTIVE", null, null));
        }
        return new Result(adSet, List.copyOf(ads), List.copyOf(failures));
    }

    /** Cel kampanii z Meta (np. OUTCOME_SALES, albo stare CONVERSIONS) → preset znany startowi. */
    static CampaignPreset presetFor(String objective) {
        if (!hasText(objective)) return CampaignPreset.TRAFFIC;
        String value = objective.trim().toUpperCase(Locale.ROOT);
        for (CampaignPreset preset : CampaignPreset.values()) {
            if (preset.metaObjective().toString().equalsIgnoreCase(value) || preset.name().equals(value)) return preset;
        }
        return switch (value) {
            case "CONVERSIONS", "PRODUCT_CATALOG_SALES" -> CampaignPreset.SALES;
            case "LEAD_GENERATION" -> CampaignPreset.LEADS;
            case "POST_ENGAGEMENT", "VIDEO_VIEWS", "PAGE_LIKES" -> CampaignPreset.ENGAGEMENT;
            case "BRAND_AWARENESS", "REACH" -> CampaignPreset.AWARENESS;
            default -> CampaignPreset.TRAFFIC;
        };
    }

    private String targetingJson(List<String> countries, List<String> audiences) {
        Map<String, Object> targeting = new LinkedHashMap<>();
        targeting.put("geo_locations", Map.of("countries", countries));
        if (!audiences.isEmpty()) {
            targeting.put("custom_audiences", audiences.stream().map(id -> Map.of("id", id)).toList());
        }
        try {
            return objectMapper.writeValueAsString(targeting);
        } catch (com.fasterxml.jackson.core.JsonProcessingException exception) {
            throw new IllegalStateException("Nie udało się zbudować targetowania", exception);
        }
    }

    private static List<String> audienceIds(List<String> raw) {
        if (raw == null) return List.of();
        return raw.stream()
                .map(id -> requireText(id, "audienceIds"))
                .distinct()
                .toList();
    }

    private static List<String> countries(List<String> raw) {
        if (raw == null || raw.isEmpty()) throw new IllegalArgumentException("countries must contain at least one country code");
        return raw.stream().map(MetaManagementWriteValidator::countryCode).distinct().toList();
    }

    private static String status(String raw) {
        String status = !hasText(raw) ? "PAUSED" : raw.trim().toUpperCase(Locale.ROOT);
        if (!status.equals("ACTIVE") && !status.equals("PAUSED"))
            throw new IllegalArgumentException("status must be ACTIVE or PAUSED");
        return status;
    }

    private static String requireText(String value, String field) {
        if (!hasText(value)) throw new IllegalArgumentException(field + " is required");
        return value.trim();
    }

    private static boolean hasText(String value) {
        return value != null && !value.isBlank();
    }
}
