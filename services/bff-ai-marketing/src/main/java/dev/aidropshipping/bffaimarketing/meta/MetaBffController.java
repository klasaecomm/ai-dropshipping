package dev.aidropshipping.bffaimarketing.meta;

import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Positive;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Instant;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import lombok.RequiredArgsConstructor;
import org.springframework.core.ParameterizedTypeReference;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.util.LinkedMultiValueMap;
import org.springframework.util.MultiValueMap;
import org.springframework.validation.annotation.Validated;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.client.RestClientResponseException;
import org.springframework.web.server.ResponseStatusException;
import org.springframework.web.util.UriComponentsBuilder;

@Validated
@RestController
@RequiredArgsConstructor
@RequestMapping("/bff/meta")
class MetaBffController {

    private static final ParameterizedTypeReference<List<Map<String, Object>>> LIST_RESPONSE =
            new ParameterizedTypeReference<>() {
            };
    private static final ParameterizedTypeReference<Map<String, Object>> MAP_RESPONSE =
            new ParameterizedTypeReference<>() {
            };
    private static final long META_MIN_DAILY_BUDGET_SUBUNITS = 370L;

    private final MetaAdsExchangeClient client;

    @PostMapping("/accounts")
    Map<String, Object> createAccount(
            @RequestHeader(HttpHeaders.AUTHORIZATION) String authorization,
            @Valid @RequestBody MetaAccountCreateRequest request) {
        return client.post(authorization, "/api/meta/accounts", request.toUpstreamPayload(), MAP_RESPONSE);
    }

    @PostMapping("/discovery/workspace")
    Map<String, Object> discoverWorkspace(
            @RequestHeader(HttpHeaders.AUTHORIZATION) String authorization,
            @Valid @RequestBody MetaDiscoveryRequest request) {
        return client.post(authorization, "/api/meta/discovery/workspace", request.toUpstreamPayload(), MAP_RESPONSE);
    }

    @GetMapping("/accounts")
    List<Map<String, Object>> accounts(@RequestHeader(HttpHeaders.AUTHORIZATION) String authorization) {
        return client.get(authorization, "/api/meta/accounts", LIST_RESPONSE);
    }

    @GetMapping("/accounts/{accountId}")
    Map<String, Object> account(
            @RequestHeader(HttpHeaders.AUTHORIZATION) String authorization,
            @PathVariable UUID accountId) {
        return client.get(authorization, "/api/meta/accounts/%s".formatted(accountId), MAP_RESPONSE);
    }

    @PatchMapping("/accounts/{accountId}")
    Map<String, Object> updateAccount(
            @RequestHeader(HttpHeaders.AUTHORIZATION) String authorization,
            @PathVariable UUID accountId,
            @Valid @RequestBody MetaAccountUpdateRequest request) {
        return client.patch(
                authorization,
                "/api/meta/accounts/%s".formatted(accountId),
                request.toUpstreamPayload(),
                MAP_RESPONSE);
    }

    @PostMapping("/accounts/{accountId}/health-check")
    Map<String, Object> healthCheck(
            @RequestHeader(HttpHeaders.AUTHORIZATION) String authorization,
            @PathVariable UUID accountId) {
        return client.post(authorization, "/api/meta/accounts/%s/health-check".formatted(accountId), null, MAP_RESPONSE);
    }

    @GetMapping("/accounts/{accountId}/launch/readiness")
    org.springframework.http.ResponseEntity<Map<String, Object>> launchReadiness(
            @RequestHeader(HttpHeaders.AUTHORIZATION) String authorization,
            @PathVariable UUID accountId) {
        Map<String, Object> account = client.get(
                authorization,
                "/api/meta/accounts/%s".formatted(accountId),
                MAP_RESPONSE);
        List<Map<String, Object>> blockers = new ArrayList<>();
        List<Map<String, Object>> warnings = new ArrayList<>();

        if (!"ACTIVE".equals(account.get("status"))) {
            blockers.add(issue(
                    "META_ACCOUNT_NOT_ACTIVE",
                    "Account must be ACTIVE before launching campaigns."));
        }
        if (!"VALID".equals(account.get("tokenStatus"))) {
            blockers.add(issue(
                    "META_TOKEN_NOT_VALID",
                    "Run health-check and refresh the Meta token before launching campaigns."));
        }
        if (!hasText(account.get("pageId"))) {
            blockers.add(issue(
                    "PAGE_ID_MISSING",
                    "Page ID is required for Meta ad object_story_spec and campaign launch creatives."));
        }

        if (blockers.isEmpty()) {
            String status="UNVERIFIED";
            Object retryAt=null;
            try {
                Map<String,Object> page=client.get(authorization,"/api/meta/accounts/%s/page-promotion".formatted(accountId),MAP_RESPONSE);
                if(page!=null && java.util.Objects.equals(page.get("metaAccountId"),account.get("metaAccountId"))
                        && java.util.Objects.equals(page.get("pageId"),account.get("pageId"))) {
                    status=String.valueOf(page.get("status"));
                    // Meta throttles the ad account (exchange cooldown): the Page was not checked, so name the throttle and its end.
                    if("UNVERIFIED".equals(status) && RATE_LIMITED.equals(page.get("code")) && hasText(page.get("retryAt"))) retryAt=page.get("retryAt");
                }
            } catch (MetaAdsExchangeUpstreamException | RestClientResponseException | org.springframework.web.client.ResourceAccessException readFailure) {
                // Account ownership/auth was checked above. A failed fresh provider read cannot enable launch.
            }
            if(retryAt!=null) blockers.add(Map.of("code",RATE_LIMITED,
                    "message","Meta chwilowo ogranicza zapytania z tego konta reklamowego (za dużo naraz). Sprawdzenie wróci po przerwie.",
                    "retryAt",retryAt));
            else if(!"ELIGIBLE".equals(status)) blockers.add(issue(
                    "ABSENT".equals(status) ? "PAGE_NOT_PROMOTABLE" : "PAGE_PROMOTION_UNVERIFIED",
                    "ABSENT".equals(status)
                        ? "Meta nie udostępnia wybranej strony do promowania na tym koncie z obecnym tokenem. Sprawdź wybór konta, strony i ich dostęp."
                        : "Nie udało się potwierdzić dostępności strony w Meta. Odśwież sprawdzenie przed uruchomieniem kampanii."));
        }

        Map<String, Object> response = new LinkedHashMap<>();
        response.put("accountId", accountId.toString());
        response.put("accountName", account.get("name"));
        response.put("metaAccountId", account.get("metaAccountId"));
        response.put("accountStatus", account.get("status"));
        response.put("tokenStatus", account.get("tokenStatus"));
        response.put("canStartWizard", blockers.isEmpty());
        response.put("safeDefaults", Map.of(
                "publish", false,
                "campaignStatus", "PAUSED",
                "adSetStatus", "PAUSED",
                "adStatus", "PAUSED"));
        response.put("supportedLaunchModes", List.of("VALIDATE_ONLY", "ASYNC_PAUSED"));
        response.put("supportedCreativeFormats", List.of(
                "SINGLE_IMAGE",
                "SINGLE_VIDEO",
                "CAROUSEL",
                "COLLECTION",
                "DPA_CATALOG"));
        response.put("requiresExplicitConfirmationFor", List.of(
                "publish=true",
                "campaign/adset/ad activate",
                "budget increase",
                "automation approve"));
        response.put("blockers", blockers);
        response.put("warnings", warnings);
        response.put(
                "metaAppModeNote",
                "If Meta returns a development-mode creative error, switch the Meta app to Live/Public before completing creative/ad creation.");
        return org.springframework.http.ResponseEntity.ok().cacheControl(org.springframework.http.CacheControl.noStore()).body(response);
    }

    // Strona marki produktu (panel kampanii): czy token konta może reklamować z tej Strony.
    // Świeży odczyt exchange'u (promote_pages, potem /me/accounts z ADVERTISE), bez zapisu w Meta; bez pageId — Strona konta.
    // Oddaje tylko stabilną diagnozę (status, kod, opis, identyfikatory, czas), nigdy treści od dostawcy.
    @GetMapping("/accounts/{accountId}/page-promotion")
    org.springframework.http.ResponseEntity<Map<String, Object>> pagePromotion(
            @RequestHeader(HttpHeaders.AUTHORIZATION) String authorization,
            @PathVariable UUID accountId,
            @org.springframework.web.bind.annotation.RequestParam(required = false) String pageId) {
        if (pageId != null && !pageId.matches("[0-9]{5,30}")) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "pageId must be a numeric Facebook Page id");
        }
        Map<String, Object> page = client.get(
                authorization,
                "/api/meta/accounts/%s/page-promotion".formatted(accountId) + (pageId == null ? "" : "?pageId=" + pageId),
                MAP_RESPONSE);
        String status = page == null ? "" : String.valueOf(page.get("status"));
        Map<String, Object> response = new LinkedHashMap<>();
        response.put("status", List.of("ELIGIBLE", "ABSENT", "UNVERIFIED").contains(status) ? status : "UNVERIFIED");
        for (String key : List.of("code", "message", "metaAccountId", "pageId", "checkedAt", "retryAt")) {
            response.put(key, page == null ? null : page.get(key));
        }
        return org.springframework.http.ResponseEntity.ok().cacheControl(org.springframework.http.CacheControl.noStore()).body(response);
    }

    // Explicit mutation; regular GET page-promotion remains read-only.
    @PostMapping("/accounts/{accountId}/page-access")
    org.springframework.http.ResponseEntity<Map<String, Object>> ensurePageAccess(
            @RequestHeader(HttpHeaders.AUTHORIZATION) String authorization,
            @PathVariable UUID accountId,
            @org.springframework.web.bind.annotation.RequestParam String pageId) {
        if (!pageId.matches("[0-9]{5,30}"))
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "pageId must be a numeric Facebook Page id");
        Map<String, Object> page = client.post(authorization,
                "/api/meta/accounts/%s/page-access?pageId=%s".formatted(accountId, pageId), Map.of(), MAP_RESPONSE);
        Map<String, Object> response = new LinkedHashMap<>();
        String status = page == null ? "" : String.valueOf(page.get("status"));
        response.put("status", List.of("ELIGIBLE", "ABSENT", "UNVERIFIED").contains(status) ? status : "UNVERIFIED");
        for (String key : List.of("code", "message", "metaAccountId", "pageId", "checkedAt", "retryAt"))
            response.put(key, page == null ? null : page.get(key));
        return org.springframework.http.ResponseEntity.ok().cacheControl(org.springframework.http.CacheControl.noStore()).body(response);
    }

    @DeleteMapping("/accounts/{accountId}")
    Map<String, Object> deactivateAccount(
            @RequestHeader(HttpHeaders.AUTHORIZATION) String authorization,
            @PathVariable UUID accountId) {
        return client.delete(authorization, "/api/meta/accounts/%s".formatted(accountId), MAP_RESPONSE);
    }

    @GetMapping("/webhooks/subscriptions")
    List<Map<String, Object>> webhookSubscriptions(@RequestHeader(HttpHeaders.AUTHORIZATION) String authorization) {
        return client.get(authorization, "/api/meta/webhooks/subscriptions", LIST_RESPONSE);
    }

    @PostMapping("/webhooks/subscriptions")
    Map<String, Object> subscribeWebhook(
            @RequestHeader(HttpHeaders.AUTHORIZATION) String authorization,
            @RequestBody Map<String, Object> request) {
        return client.post(authorization, "/api/meta/webhooks/subscriptions", request, MAP_RESPONSE);
    }

    @GetMapping("/accounts/{accountId}/dashboard")
    Map<String, Object> dashboard(
            @RequestHeader(HttpHeaders.AUTHORIZATION) String authorization,
            @PathVariable UUID accountId,
            @RequestParam(defaultValue = "last_30d") String datePreset) {
        List<Map<String, Object>> partialErrors = new ArrayList<>();
        List<Map<String, Object>> campaigns = pageItems(safeGetMap(
                authorization,
                "campaigns",
                partialErrors,
                "/api/meta/accounts/%s/command-center/campaigns?page=0&size=20".formatted(accountId)));
        List<Map<String, Object>> insights = safeGetList(
                authorization,
                "insights",
                partialErrors,
                "/api/meta/accounts/%s/command-center/quality".formatted(accountId));
        return Map.of(
                "campaigns", campaigns,
                "insights", insights,
                "datePreset", datePreset,
                "source", "command-center-read-model",
                "partialErrors", partialErrors);
    }

    @GetMapping("/accounts/{accountId}/command-center")
    Map<String, Object> commandCenter(
            @RequestHeader(HttpHeaders.AUTHORIZATION) String authorization,
            @PathVariable UUID accountId,
            @RequestParam(required = false) LocalDate dateFrom,
            @RequestParam(required = false) LocalDate dateTo,
            @RequestParam(defaultValue = "0") int campaignPage,
            @RequestParam(defaultValue = "20") int campaignSize,
            @RequestParam(defaultValue = "0") int adsetPage,
            @RequestParam(defaultValue = "20") int adsetSize,
            @RequestParam(required = false) String campaignSearch,
            @RequestParam(required = false) String campaignStatus,
            @RequestParam(required = false) String campaignEffectiveStatus,
            @RequestParam(required = false) String adsetSearch,
            @RequestParam(required = false) String adsetCampaignId,
            @RequestParam(required = false) String adsetStatus,
            @RequestParam(required = false) String adsetEffectiveStatus) {
        String rangeQuery = query(params("dateFrom", dateFrom, "dateTo", dateTo));
        List<Map<String, Object>> partialErrors = new ArrayList<>();
        Map<String, Object> overview = safeGetMap(
                authorization,
                "overview",
                partialErrors,
                "/api/meta/accounts/%s/command-center/overview%s".formatted(accountId, rangeQuery));
        Map<String, Object> campaignsPage = safeGetMap(
                authorization,
                "campaigns",
                partialErrors,
                "/api/meta/accounts/%s/command-center/campaigns%s".formatted(
                        accountId,
                        query(params(
                                "page", campaignPage,
                                "size", campaignSize,
                                "search", campaignSearch,
                                "status", campaignStatus,
                                "effectiveStatus", campaignEffectiveStatus))));
        List<Map<String, Object>> campaigns = pageItems(campaignsPage);
        Map<String, Object> adsetsPage = safeGetMap(
                authorization,
                "adsets",
                partialErrors,
                "/api/meta/accounts/%s/command-center/adsets%s".formatted(
                        accountId,
                        query(params(
                                "page", adsetPage,
                                "size", adsetSize,
                                "search", adsetSearch,
                                "campaignId", adsetCampaignId,
                                "status", adsetStatus,
                                "effectiveStatus", adsetEffectiveStatus))));
        List<Map<String, Object>> adsets = pageItems(adsetsPage);
        List<Map<String, Object>> quality = safeGetList(
                authorization,
                "quality",
                partialErrors,
                "/api/meta/accounts/%s/command-center/quality%s".formatted(accountId, rangeQuery));
        List<Map<String, Object>> cohorts = safeGetList(
                authorization,
                "cohorts",
                partialErrors,
                "/api/meta/accounts/%s/command-center/cohorts".formatted(accountId));
        List<Map<String, Object>> recommendations = safeGetList(
                authorization,
                "pendingRecommendations",
                partialErrors,
                "/api/meta/accounts/%s/automation/recommendations?status=PENDING_APPROVAL".formatted(accountId));
        return Map.of(
                "overview", overview,
                "campaigns", campaigns,
                "campaignsPage", campaignsPage,
                "adsets", adsets,
                "adsetsPage", adsetsPage,
                "quality", quality,
                "cohorts", cohorts,
                "pendingRecommendations", recommendations,
                "partialErrors", partialErrors);
    }

    @GetMapping("/accounts/{accountId}/command-center/overview")
    Map<String, Object> commandCenterOverview(
            @RequestHeader(HttpHeaders.AUTHORIZATION) String authorization,
            @PathVariable UUID accountId,
            @RequestParam(required = false) LocalDate dateFrom,
            @RequestParam(required = false) LocalDate dateTo) {
        return client.get(
                authorization,
                "/api/meta/accounts/%s/command-center/overview%s".formatted(
                        accountId,
                        query(params("dateFrom", dateFrom, "dateTo", dateTo))),
                MAP_RESPONSE);
    }

    @GetMapping("/accounts/{accountId}/command-center/campaigns")
    Map<String, Object> commandCenterCampaigns(
            @RequestHeader(HttpHeaders.AUTHORIZATION) String authorization,
            @PathVariable UUID accountId,
            @RequestParam(defaultValue = "0") int page,
            @RequestParam(defaultValue = "20") int size,
            @RequestParam(required = false) String search,
            @RequestParam(required = false) String status,
            @RequestParam(required = false) String effectiveStatus) {
        return client.get(
                authorization,
                "/api/meta/accounts/%s/command-center/campaigns%s".formatted(
                        accountId,
                        query(params(
                                "page", page,
                                "size", size,
                                "search", search,
                                "status", status,
                                "effectiveStatus", effectiveStatus))),
                MAP_RESPONSE);
    }

    @GetMapping("/accounts/{accountId}/command-center/adsets")
    Map<String, Object> commandCenterAdSets(
            @RequestHeader(HttpHeaders.AUTHORIZATION) String authorization,
            @PathVariable UUID accountId,
            @RequestParam(defaultValue = "0") int page,
            @RequestParam(defaultValue = "20") int size,
            @RequestParam(required = false) String search,
            @RequestParam(required = false) String campaignId,
            @RequestParam(required = false) String status,
            @RequestParam(required = false) String effectiveStatus) {
        return client.get(
                authorization,
                "/api/meta/accounts/%s/command-center/adsets%s".formatted(
                        accountId,
                        query(params(
                                "page", page,
                                "size", size,
                                "search", search,
                                "campaignId", campaignId,
                                "status", status,
                                "effectiveStatus", effectiveStatus))),
                MAP_RESPONSE);
    }

    @GetMapping("/accounts/{accountId}/command-center/quality")
    List<Map<String, Object>> commandCenterQuality(
            @RequestHeader(HttpHeaders.AUTHORIZATION) String authorization,
            @PathVariable UUID accountId,
            @RequestParam(required = false) LocalDate dateFrom,
            @RequestParam(required = false) LocalDate dateTo) {
        return client.get(
                authorization,
                "/api/meta/accounts/%s/command-center/quality%s".formatted(
                        accountId,
                        query(params("dateFrom", dateFrom, "dateTo", dateTo))),
                LIST_RESPONSE);
    }

    /**
     * Wyniki kampanii (wydatek, wyswietlenia, klikniecia) prosto z odczytu Meta
     * w meta-ads-exchange. Panel dropshippingu liczy z tego dzienne migawki jakosci
     * dla automatu i zakladke "Analiza kampanii" - bez tego widzial tylko nazwy.
     */
    @GetMapping("/accounts/{accountId}/campaign-insights")
    List<Map<String, Object>> campaignInsights(
            @RequestHeader(HttpHeaders.AUTHORIZATION) String authorization,
            @PathVariable UUID accountId,
            @RequestParam(defaultValue = "last_30d") String datePreset,
            @RequestParam(defaultValue = "campaign") String level,
            @RequestParam(required = false) String from,
            @RequestParam(required = false) String to) {
        if (!List.of("campaign", "adset", "ad").contains(level))
            throw new IllegalArgumentException("Unsupported Meta insights level");
        return client.get(
                authorization,
                "/api/meta/accounts/%s/campaign-insights%s".formatted(
                        accountId,
                        query(params("datePreset", datePreset, "level", level, "from", from, "to", to))),
                LIST_RESPONSE);
    }

    @GetMapping("/accounts/{accountId}/command-center/cohorts")
    List<Map<String, Object>> commandCenterCohorts(
            @RequestHeader(HttpHeaders.AUTHORIZATION) String authorization,
            @PathVariable UUID accountId) {
        return client.get(
                authorization,
                "/api/meta/accounts/%s/command-center/cohorts".formatted(accountId),
                LIST_RESPONSE);
    }

    @GetMapping("/accounts/{accountId}/campaigns/{campaignId}")
    Map<String, Object> campaign(
            @RequestHeader(HttpHeaders.AUTHORIZATION) String authorization,
            @PathVariable UUID accountId,
            @PathVariable String campaignId) {
        return client.get(
                authorization,
                "/api/meta/accounts/%s/campaigns/%s".formatted(accountId, campaignId),
                MAP_RESPONSE);
    }

    @GetMapping("/accounts/{accountId}/campaigns/{campaignId}/adsets")
    List<Map<String, Object>> campaignAdSets(
            @RequestHeader(HttpHeaders.AUTHORIZATION) String authorization,
            @PathVariable UUID accountId,
            @PathVariable String campaignId) {
        return client.get(
                authorization,
                "/api/meta/accounts/%s/campaigns/%s/adsets".formatted(accountId, campaignId),
                LIST_RESPONSE);
    }

    /** Nowy zestaw reklam w istniejącej kampanii; reklamy z biblioteki kreacji panelu. */
    @PostMapping("/accounts/{accountId}/campaigns/{campaignId}/adsets")
    Map<String, Object> appendAdSet(
            @RequestHeader(HttpHeaders.AUTHORIZATION) String authorization,
            @PathVariable UUID accountId,
            @PathVariable String campaignId,
            @RequestBody Map<String, Object> request) {
        return client.post(
                authorization,
                "/api/meta/accounts/%s/campaigns/%s/adsets".formatted(accountId, campaignId),
                request,
                MAP_RESPONSE);
    }

    @GetMapping("/accounts/{accountId}/campaigns/{campaignId}/ads")
    List<Map<String, Object>> campaignAds(
            @RequestHeader(HttpHeaders.AUTHORIZATION) String authorization,
            @PathVariable UUID accountId,
            @PathVariable String campaignId) {
        return client.get(
                authorization,
                "/api/meta/accounts/%s/campaigns/%s/ads".formatted(accountId, campaignId),
                LIST_RESPONSE);
    }

    @GetMapping("/accounts/{accountId}/campaigns/{campaignId}/hierarchy")
    Map<String, Object> campaignHierarchy(
            @RequestHeader(HttpHeaders.AUTHORIZATION) String authorization,
            @PathVariable UUID accountId,
            @PathVariable String campaignId) {
        return client.get(
                authorization,
                "/api/meta/accounts/%s/campaigns/%s/hierarchy".formatted(accountId, campaignId),
                MAP_RESPONSE);
    }

    @PostMapping("/accounts/{accountId}/campaigns/{campaignId}/refresh")
    Map<String, Object> refreshCampaignDetails(
            @RequestHeader(HttpHeaders.AUTHORIZATION) String authorization,
            @PathVariable UUID accountId,
            @PathVariable String campaignId) {
        return client.post(
                authorization,
                "/api/meta/accounts/%s/campaigns/%s/refresh".formatted(accountId, campaignId),
                null,
                MAP_RESPONSE);
    }

    @PatchMapping("/accounts/{accountId}/campaigns/{campaignId}")
    Map<String, Object> updateCampaign(
            @RequestHeader(HttpHeaders.AUTHORIZATION) String authorization,
            @PathVariable UUID accountId,
            @PathVariable String campaignId,
            @Valid @RequestBody MetaCampaignUpdateRequest request) {
        return client.patch(
                authorization,
                "/api/meta/accounts/%s/campaigns/%s".formatted(accountId, campaignId),
                request.toUpstreamPayload(),
                MAP_RESPONSE);
    }

    @PostMapping("/accounts/{accountId}/campaigns/{campaignId}/pause")
    Map<String, Object> pauseCampaign(
            @RequestHeader(HttpHeaders.AUTHORIZATION) String authorization,
            @PathVariable UUID accountId,
            @PathVariable String campaignId) {
        return client.patch(
                authorization,
                "/api/meta/accounts/%s/campaigns/%s/status".formatted(accountId, campaignId),
                Map.of("status", "PAUSED"),
                MAP_RESPONSE);
    }

    @PostMapping("/accounts/{accountId}/campaigns/{campaignId}/activate")
    Map<String, Object> activateCampaign(
            @RequestHeader(HttpHeaders.AUTHORIZATION) String authorization,
            @PathVariable UUID accountId,
            @PathVariable String campaignId) {
        return client.patch(
                authorization,
                "/api/meta/accounts/%s/campaigns/%s/status".formatted(accountId, campaignId),
                Map.of("status", "ACTIVE"),
                MAP_RESPONSE);
    }

    @PostMapping("/accounts/{accountId}/adsets/{adSetId}/budget")
    Map<String, Object> changeAdSetBudget(
            @RequestHeader(HttpHeaders.AUTHORIZATION) String authorization,
            @PathVariable UUID accountId,
            @PathVariable String adSetId,
            @Valid @RequestBody BudgetChangeRequest request) {
        return client.patch(
                authorization,
                "/api/meta/accounts/%s/adsets/%s".formatted(accountId, adSetId),
                Map.of("dailyBudget", request.dailyBudget()),
                MAP_RESPONSE);
    }

    @PostMapping("/accounts/{accountId}/adsets/{adSetId}/pause")
    Map<String, Object> pauseAdSet(
            @RequestHeader(HttpHeaders.AUTHORIZATION) String authorization,
            @PathVariable UUID accountId,
            @PathVariable String adSetId) {
        return client.patch(
                authorization,
                "/api/meta/accounts/%s/adsets/%s/status".formatted(accountId, adSetId),
                Map.of("status", "PAUSED"),
                MAP_RESPONSE);
    }

    /** Archiwizacja zamiast usuwania: zestaw znika z panelu, Meta zachowuje historię. */
    @PostMapping("/accounts/{accountId}/adsets/{adSetId}/archive")
    Map<String, Object> archiveAdSet(
            @RequestHeader(HttpHeaders.AUTHORIZATION) String authorization,
            @PathVariable UUID accountId,
            @PathVariable String adSetId) {
        return client.patch(
                authorization,
                "/api/meta/accounts/%s/adsets/%s/status".formatted(accountId, adSetId),
                Map.of("status", "ARCHIVED"),
                MAP_RESPONSE);
    }

    /** Nowa reklama w istniejącym zestawie; plik z biblioteki kreacji panelu. */
    @PostMapping("/accounts/{accountId}/adsets/{adSetId}/ads")
    Map<String, Object> appendAd(
            @RequestHeader(HttpHeaders.AUTHORIZATION) String authorization,
            @PathVariable UUID accountId,
            @PathVariable String adSetId,
            @RequestBody Map<String, Object> request) {
        return client.post(
                authorization,
                "/api/meta/accounts/%s/adsets/%s/ads".formatted(accountId, adSetId),
                request,
                MAP_RESPONSE);
    }

    @PostMapping("/accounts/{accountId}/adsets/{adSetId}/activate")
    Map<String, Object> activateAdSet(
            @RequestHeader(HttpHeaders.AUTHORIZATION) String authorization,
            @PathVariable UUID accountId,
            @PathVariable String adSetId) {
        return client.patch(
                authorization,
                "/api/meta/accounts/%s/adsets/%s/status".formatted(accountId, adSetId),
                Map.of("status", "ACTIVE"),
                MAP_RESPONSE);
    }

    @PostMapping("/accounts/{accountId}/ads/{adId}/pause")
    Map<String, Object> pauseAd(
            @RequestHeader(HttpHeaders.AUTHORIZATION) String authorization,
            @PathVariable UUID accountId,
            @PathVariable String adId) {
        return client.patch(
                authorization,
                "/api/meta/accounts/%s/ads/%s/status".formatted(accountId, adId),
                Map.of("status", "PAUSED"),
                MAP_RESPONSE);
    }

    /** Archiwizacja zamiast usuwania: reklama znika z panelu, Meta zachowuje historię. */
    @PostMapping("/accounts/{accountId}/ads/{adId}/archive")
    Map<String, Object> archiveAd(
            @RequestHeader(HttpHeaders.AUTHORIZATION) String authorization,
            @PathVariable UUID accountId,
            @PathVariable String adId) {
        return client.patch(
                authorization,
                "/api/meta/accounts/%s/ads/%s/status".formatted(accountId, adId),
                Map.of("status", "ARCHIVED"),
                MAP_RESPONSE);
    }

    @PostMapping("/accounts/{accountId}/ads/{adId}/activate")
    Map<String, Object> activateAd(
            @RequestHeader(HttpHeaders.AUTHORIZATION) String authorization,
            @PathVariable UUID accountId,
            @PathVariable String adId) {
        return client.patch(
                authorization,
                "/api/meta/accounts/%s/ads/%s/status".formatted(accountId, adId),
                Map.of("status", "ACTIVE"),
                MAP_RESPONSE);
    }

    @PatchMapping("/accounts/{accountId}/ads/{adId}")
    Map<String, Object> updateAd(
            @RequestHeader(HttpHeaders.AUTHORIZATION) String authorization,
            @PathVariable UUID accountId,
            @PathVariable String adId,
            @Valid @RequestBody MetaAdUpdateRequest request) {
        return client.patch(
                authorization,
                "/api/meta/accounts/%s/ads/%s".formatted(accountId, adId),
                request.toUpstreamPayload(),
                MAP_RESPONSE);
    }

    @GetMapping("/accounts/{accountId}/targeting/search")
    List<Map<String, Object>> targetingSearch(
            @RequestHeader(HttpHeaders.AUTHORIZATION) String authorization,
            @PathVariable UUID accountId,
            @RequestParam(defaultValue = "adinterest") String type,
            @RequestParam String q) {
        return client.get(
                authorization,
                "/api/meta/accounts/%s/targeting/search%s".formatted(
                        accountId,
                        query(params("type", type, "q", q))),
                LIST_RESPONSE);
    }

    @PostMapping("/accounts/{accountId}/assets/images/upload-from-storage")
    Map<String, Object> uploadImageFromStorage(
            @RequestHeader(HttpHeaders.AUTHORIZATION) String authorization,
            @PathVariable UUID accountId,
            @RequestBody Map<String, Object> request) {
        return client.post(
                authorization,
                "/api/meta/accounts/%s/assets/images/upload-from-storage".formatted(accountId),
                request,
                MAP_RESPONSE);
    }

    @PostMapping("/accounts/{accountId}/assets/videos/upload-from-storage")
    Map<String, Object> uploadVideoFromStorage(
            @RequestHeader(HttpHeaders.AUTHORIZATION) String authorization,
            @PathVariable UUID accountId,
            @RequestBody Map<String, Object> request) {
        return client.post(
                authorization,
                "/api/meta/accounts/%s/assets/videos/upload-from-storage".formatted(accountId),
                request,
                MAP_RESPONSE);
    }

    @PostMapping("/accounts/{accountId}/creatives")
    Map<String, Object> createCreative(
            @RequestHeader(HttpHeaders.AUTHORIZATION) String authorization,
            @PathVariable UUID accountId,
            @RequestBody Map<String, Object> request) {
        return client.post(
                authorization,
                "/api/meta/accounts/%s/creatives".formatted(accountId),
                request,
                MAP_RESPONSE);
    }

    @PostMapping("/accounts/{accountId}/launch/full")
    Map<String, Object> launchFull(
            @RequestHeader(HttpHeaders.AUTHORIZATION) String authorization,
            @PathVariable UUID accountId,
            @RequestBody Map<String, Object> request) {
        return client.post(
                authorization,
                "/api/meta/accounts/%s/launch/full".formatted(accountId),
                normalizeFullLaunchRequest(accountId, request),
                MAP_RESPONSE);
    }

    @PostMapping("/accounts/{accountId}/launch/full/async")
    Map<String, Object> launchFullAsync(
            @RequestHeader(HttpHeaders.AUTHORIZATION) String authorization,
            @PathVariable UUID accountId,
            @RequestBody Map<String, Object> request) {
        return client.post(
                authorization,
                "/api/meta/accounts/%s/launch/full/async".formatted(accountId),
                normalizeFullLaunchRequest(accountId, request),
                MAP_RESPONSE);
    }

    @PostMapping("/accounts/{accountId}/launch/full/cancel-unaccepted")
    Map<String,Object> cancelUnacceptedFullLaunch(@RequestHeader(HttpHeaders.AUTHORIZATION) String authorization,
            @PathVariable UUID accountId,@RequestBody Map<String,Object> request) {
        return client.post(authorization,"/api/meta/accounts/%s/launch/full/cancel-unaccepted".formatted(accountId),normalizeFullLaunchRequest(accountId,request),MAP_RESPONSE);
    }

    @GetMapping("/accounts/{accountId}/launch/full")
    Map<String,Object> fullLaunchHistory(@RequestHeader(HttpHeaders.AUTHORIZATION) String authorization,
            @PathVariable UUID accountId, @org.springframework.web.bind.annotation.RequestParam(required=false) String productId,
            @org.springframework.web.bind.annotation.RequestParam(defaultValue="0") int page,
            @org.springframework.web.bind.annotation.RequestParam(defaultValue="20") int size) {
        String query="?page="+page+"&size="+size+(productId==null?"":"&productId="+java.net.URLEncoder.encode(productId,java.nio.charset.StandardCharsets.UTF_8));
        return client.get(authorization,"/api/meta/accounts/%s/launch/full".formatted(accountId)+query,MAP_RESPONSE);
    }
    @GetMapping("/accounts/{accountId}/launch/full/by-key")
    Map<String,Object> fullLaunchByKey(@RequestHeader(HttpHeaders.AUTHORIZATION) String authorization,
            @PathVariable UUID accountId, @org.springframework.web.bind.annotation.RequestParam String idempotencyKey) {
        return client.getWithUriVariables(authorization,
                "/api/meta/accounts/%s/launch/full/by-key?idempotencyKey={key}".formatted(accountId),
                Map.of("key",idempotencyKey),MAP_RESPONSE);
    }
    @GetMapping("/accounts/{accountId}/launch/full/{requestId}/inspection")
    Map<String,Object> fullLaunchInspection(@RequestHeader(HttpHeaders.AUTHORIZATION) String authorization,
            @PathVariable UUID accountId, @PathVariable UUID requestId) {
        return client.get(authorization,"/api/meta/accounts/%s/launch/full/%s/inspection".formatted(accountId,requestId),MAP_RESPONSE);
    }

    @GetMapping("/accounts/{accountId}/launch/full/{requestId}/verification")
    org.springframework.http.ResponseEntity<Map<String,Object>> fullLaunchVerification(@RequestHeader(HttpHeaders.AUTHORIZATION) String authorization,
            @PathVariable UUID accountId, @PathVariable UUID requestId) {
        return org.springframework.http.ResponseEntity.ok().cacheControl(org.springframework.http.CacheControl.noStore())
                .body(client.get(authorization,"/api/meta/accounts/%s/launch/full/%s/verification".formatted(accountId,requestId),MAP_RESPONSE));
    }

    @GetMapping("/accounts/{accountId}/launch/full/{requestId}/partial-resolution")
    org.springframework.http.ResponseEntity<Map<String,Object>> partialLaunchHistory(@RequestHeader(HttpHeaders.AUTHORIZATION) String authorization,
            @PathVariable UUID accountId,@PathVariable UUID requestId) {
        return org.springframework.http.ResponseEntity.ok().cacheControl(org.springframework.http.CacheControl.noStore())
                .body(client.get(authorization,"/api/meta/accounts/%s/launch/full/%s/partial-resolution".formatted(accountId,requestId),MAP_RESPONSE));
    }
    @PostMapping("/accounts/{accountId}/launch/full/{requestId}/partial-resolution/prepare")
    org.springframework.http.ResponseEntity<Map<String,Object>> preparePartialLaunch(@RequestHeader(HttpHeaders.AUTHORIZATION) String authorization,
            @PathVariable UUID accountId,@PathVariable UUID requestId,@RequestBody Map<String,Object> input) {
        return org.springframework.http.ResponseEntity.ok().cacheControl(org.springframework.http.CacheControl.noStore())
                .body(client.post(authorization,"/api/meta/accounts/%s/launch/full/%s/partial-resolution/prepare".formatted(accountId,requestId),input,MAP_RESPONSE));
    }
    @PostMapping("/accounts/{accountId}/launch/full/{requestId}/partial-resolution/accept")
    org.springframework.http.ResponseEntity<Map<String,Object>> acceptPartialLaunch(@RequestHeader(HttpHeaders.AUTHORIZATION) String authorization,
            @PathVariable UUID accountId,@PathVariable UUID requestId,@RequestBody Map<String,Object> input) {
        return org.springframework.http.ResponseEntity.ok().cacheControl(org.springframework.http.CacheControl.noStore())
                .body(client.post(authorization,"/api/meta/accounts/%s/launch/full/%s/partial-resolution/accept".formatted(accountId,requestId),input,MAP_RESPONSE));
    }

    @GetMapping("/accounts/{accountId}/launch/full/{requestId}/resolution")
    org.springframework.http.ResponseEntity<Map<String,Object>> fullLaunchResolution(@RequestHeader(HttpHeaders.AUTHORIZATION) String authorization,
            @PathVariable UUID accountId,@PathVariable UUID requestId) {
        return org.springframework.http.ResponseEntity.ok().cacheControl(org.springframework.http.CacheControl.noStore())
                .body(client.get(authorization,"/api/meta/accounts/%s/launch/full/%s/resolution".formatted(accountId,requestId),MAP_RESPONSE));
    }

    @PostMapping("/accounts/{accountId}/launch/full/{requestId}/resolution/prepare")
    org.springframework.http.ResponseEntity<Map<String,Object>> prepareFullLaunchResolution(@RequestHeader(HttpHeaders.AUTHORIZATION) String authorization,
            @PathVariable UUID accountId,@PathVariable UUID requestId) {
        return org.springframework.http.ResponseEntity.ok().cacheControl(org.springframework.http.CacheControl.noStore())
                .body(client.post(authorization,"/api/meta/accounts/%s/launch/full/%s/resolution/prepare".formatted(accountId,requestId),Map.of(),MAP_RESPONSE));
    }

    @PostMapping("/accounts/{accountId}/launch/full/{requestId}/resolution/accept")
    org.springframework.http.ResponseEntity<Map<String,Object>> acceptFullLaunchResolution(@RequestHeader(HttpHeaders.AUTHORIZATION) String authorization,
            @PathVariable UUID accountId,@PathVariable UUID requestId,@RequestBody Map<String,Object> request) {
        return org.springframework.http.ResponseEntity.ok().cacheControl(org.springframework.http.CacheControl.noStore())
                .body(client.post(authorization,"/api/meta/accounts/%s/launch/full/%s/resolution/accept".formatted(accountId,requestId),request,MAP_RESPONSE));
    }

    @GetMapping("/accounts/{accountId}/launch/full/{requestId}")
    Map<String, Object> fullLaunchStatus(
            @RequestHeader(HttpHeaders.AUTHORIZATION) String authorization,
            @PathVariable UUID accountId,
            @PathVariable UUID requestId) {
        return client.get(
                authorization,
                "/api/meta/accounts/%s/launch/full/%s".formatted(accountId, requestId),
                MAP_RESPONSE);
    }

    @PostMapping("/accounts/{accountId}/launch/full/{requestId}/retry")
    Map<String, Object> retryFullLaunch(
            @RequestHeader(HttpHeaders.AUTHORIZATION) String authorization,
            @PathVariable UUID accountId,
            @PathVariable UUID requestId) {
        return client.post(
                authorization,
                "/api/meta/accounts/%s/launch/full/%s/retry".formatted(accountId, requestId),
                null,
                MAP_RESPONSE);
    }

    @PostMapping("/accounts/{accountId}/launch/full/validate")
    Map<String, Object> validateFullLaunch(
            @RequestHeader(HttpHeaders.AUTHORIZATION) String authorization,
            @PathVariable UUID accountId,
            @RequestBody Map<String, Object> request) {
        return client.post(
                authorization,
                "/api/meta/accounts/%s/launch/full/validate".formatted(accountId),
                normalizeFullLaunchRequest(accountId, request),
                MAP_RESPONSE);
    }

    @GetMapping("/accounts/{accountId}/instant-experiences")
    List<Map<String, Object>> instantExperiences(
            @RequestHeader(HttpHeaders.AUTHORIZATION) String authorization,
            @PathVariable UUID accountId) {
        return client.get(
                authorization,
                "/api/meta/accounts/%s/instant-experiences".formatted(accountId),
                LIST_RESPONSE);
    }

    @PostMapping("/accounts/{accountId}/instant-experiences")
    Map<String, Object> createInstantExperience(
            @RequestHeader(HttpHeaders.AUTHORIZATION) String authorization,
            @PathVariable UUID accountId,
            @RequestBody Map<String, Object> request) {
        return client.post(
                authorization,
                "/api/meta/accounts/%s/instant-experiences".formatted(accountId),
                request,
                MAP_RESPONSE);
    }

    @GetMapping("/accounts/{accountId}/audiences")
    List<Map<String, Object>> audiences(
            @RequestHeader(HttpHeaders.AUTHORIZATION) String authorization,
            @PathVariable UUID accountId) {
        return client.get(
                authorization,
                "/api/meta/accounts/%s/audiences".formatted(accountId),
                LIST_RESPONSE);
    }

    @PostMapping("/accounts/{accountId}/audiences/custom")
    Map<String, Object> createCustomAudience(
            @RequestHeader(HttpHeaders.AUTHORIZATION) String authorization,
            @PathVariable UUID accountId,
            @RequestBody Map<String, Object> request) {
        return client.post(
                authorization,
                "/api/meta/accounts/%s/audiences/custom".formatted(accountId),
                request,
                MAP_RESPONSE);
    }

    @PostMapping("/accounts/{accountId}/audiences/lookalike")
    Map<String, Object> createLookalikeAudience(
            @RequestHeader(HttpHeaders.AUTHORIZATION) String authorization,
            @PathVariable UUID accountId,
            @RequestBody Map<String, Object> request) {
        return client.post(
                authorization,
                "/api/meta/accounts/%s/audiences/lookalike".formatted(accountId),
                request,
                MAP_RESPONSE);
    }

    @PostMapping("/accounts/{accountId}/audiences/lookalike/batch")
    List<Map<String, Object>> createLookalikeAudiencesBatch(
            @RequestHeader(HttpHeaders.AUTHORIZATION) String authorization,
            @PathVariable UUID accountId,
            @RequestBody Map<String, Object> request) {
        return client.post(
                authorization,
                "/api/meta/accounts/%s/audiences/lookalike/batch".formatted(accountId),
                request,
                LIST_RESPONSE);
    }

    @PostMapping("/accounts/{accountId}/audiences/{audienceId}/users")
    Map<String, Object> uploadAudienceUsers(
            @RequestHeader(HttpHeaders.AUTHORIZATION) String authorization,
            @PathVariable UUID accountId,
            @PathVariable String audienceId,
            @RequestBody Map<String, Object> request) {
        return client.post(
                authorization,
                "/api/meta/accounts/%s/audiences/%s/users".formatted(accountId, audienceId),
                request,
                MAP_RESPONSE);
    }

    @PostMapping("/accounts/{accountId}/audiences/{audienceId}/sync")
    Map<String, Object> syncAudience(
            @RequestHeader(HttpHeaders.AUTHORIZATION) String authorization,
            @PathVariable UUID accountId,
            @PathVariable String audienceId) {
        return client.post(
                authorization,
                "/api/meta/accounts/%s/audiences/%s/sync".formatted(accountId, audienceId),
                null,
                MAP_RESPONSE);
    }

    @PatchMapping("/accounts/{accountId}/audiences/{audienceId}")
    Map<String, Object> updateAudience(
            @RequestHeader(HttpHeaders.AUTHORIZATION) String authorization,
            @PathVariable UUID accountId,
            @PathVariable String audienceId,
            @RequestBody Map<String, Object> request) {
        return client.patch(
                authorization,
                "/api/meta/accounts/%s/audiences/%s".formatted(accountId, audienceId),
                request,
                MAP_RESPONSE);
    }

    @DeleteMapping("/accounts/{accountId}/audiences/{audienceId}")
    Map<String, Object> deleteAudience(
            @RequestHeader(HttpHeaders.AUTHORIZATION) String authorization,
            @PathVariable UUID accountId,
            @PathVariable String audienceId) {
        return client.delete(
                authorization,
                "/api/meta/accounts/%s/audiences/%s".formatted(accountId, audienceId),
                MAP_RESPONSE);
    }

    @GetMapping("/accounts/{accountId}/catalogs")
    List<Map<String, Object>> catalogs(
            @RequestHeader(HttpHeaders.AUTHORIZATION) String authorization,
            @PathVariable UUID accountId) {
        return client.get(authorization, "/api/meta/accounts/%s/catalogs".formatted(accountId), LIST_RESPONSE);
    }

    @PostMapping("/accounts/{accountId}/catalogs")
    Map<String, Object> createCatalog(
            @RequestHeader(HttpHeaders.AUTHORIZATION) String authorization,
            @PathVariable UUID accountId,
            @RequestBody Map<String, Object> request) {
        return client.post(authorization, "/api/meta/accounts/%s/catalogs".formatted(accountId), request, MAP_RESPONSE);
    }

    @PatchMapping("/accounts/{accountId}/catalogs/{catalogId}")
    Map<String, Object> updateCatalog(
            @RequestHeader(HttpHeaders.AUTHORIZATION) String authorization,
            @PathVariable UUID accountId,
            @PathVariable UUID catalogId,
            @RequestBody Map<String, Object> request) {
        return client.patch(
                authorization,
                "/api/meta/accounts/%s/catalogs/%s".formatted(accountId, catalogId),
                request,
                MAP_RESPONSE);
    }

    @PostMapping("/accounts/{accountId}/catalogs/{catalogId}/sync")
    Map<String, Object> syncCatalog(
            @RequestHeader(HttpHeaders.AUTHORIZATION) String authorization,
            @PathVariable UUID accountId,
            @PathVariable UUID catalogId) {
        return client.post(
                authorization,
                "/api/meta/accounts/%s/catalogs/%s/sync".formatted(accountId, catalogId),
                null,
                MAP_RESPONSE);
    }

    @DeleteMapping("/accounts/{accountId}/catalogs/{catalogId}")
    Map<String, Object> deleteCatalog(
            @RequestHeader(HttpHeaders.AUTHORIZATION) String authorization,
            @PathVariable UUID accountId,
            @PathVariable UUID catalogId) {
        return client.delete(
                authorization,
                "/api/meta/accounts/%s/catalogs/%s".formatted(accountId, catalogId),
                MAP_RESPONSE);
    }

    @GetMapping("/accounts/{accountId}/catalogs/{catalogId}/product-sets")
    List<Map<String, Object>> productSets(
            @RequestHeader(HttpHeaders.AUTHORIZATION) String authorization,
            @PathVariable UUID accountId,
            @PathVariable UUID catalogId) {
        return client.get(
                authorization,
                "/api/meta/accounts/%s/catalogs/%s/product-sets".formatted(accountId, catalogId),
                LIST_RESPONSE);
    }

    @PostMapping("/accounts/{accountId}/catalogs/{catalogId}/product-sets")
    Map<String, Object> createProductSet(
            @RequestHeader(HttpHeaders.AUTHORIZATION) String authorization,
            @PathVariable UUID accountId,
            @PathVariable UUID catalogId,
            @RequestBody Map<String, Object> request) {
        return client.post(
                authorization,
                "/api/meta/accounts/%s/catalogs/%s/product-sets".formatted(accountId, catalogId),
                request,
                MAP_RESPONSE);
    }

    @PatchMapping("/accounts/{accountId}/catalogs/{catalogId}/product-sets/{productSetId}")
    Map<String, Object> updateProductSet(
            @RequestHeader(HttpHeaders.AUTHORIZATION) String authorization,
            @PathVariable UUID accountId,
            @PathVariable UUID catalogId,
            @PathVariable UUID productSetId,
            @RequestBody Map<String, Object> request) {
        return client.patch(
                authorization,
                "/api/meta/accounts/%s/catalogs/%s/product-sets/%s".formatted(accountId, catalogId, productSetId),
                request,
                MAP_RESPONSE);
    }

    @PostMapping("/accounts/{accountId}/catalogs/{catalogId}/product-sets/{productSetId}/sync")
    Map<String, Object> syncProductSet(
            @RequestHeader(HttpHeaders.AUTHORIZATION) String authorization,
            @PathVariable UUID accountId,
            @PathVariable UUID catalogId,
            @PathVariable UUID productSetId) {
        return client.post(
                authorization,
                "/api/meta/accounts/%s/catalogs/%s/product-sets/%s/sync".formatted(accountId, catalogId, productSetId),
                null,
                MAP_RESPONSE);
    }

    @DeleteMapping("/accounts/{accountId}/catalogs/{catalogId}/product-sets/{productSetId}")
    Map<String, Object> deleteProductSet(
            @RequestHeader(HttpHeaders.AUTHORIZATION) String authorization,
            @PathVariable UUID accountId,
            @PathVariable UUID catalogId,
            @PathVariable UUID productSetId) {
        return client.delete(
                authorization,
                "/api/meta/accounts/%s/catalogs/%s/product-sets/%s".formatted(accountId, catalogId, productSetId),
                MAP_RESPONSE);
    }

    @GetMapping("/accounts/{accountId}/catalogs/{catalogId}/feeds")
    List<Map<String, Object>> feeds(
            @RequestHeader(HttpHeaders.AUTHORIZATION) String authorization,
            @PathVariable UUID accountId,
            @PathVariable UUID catalogId) {
        return client.get(
                authorization,
                "/api/meta/accounts/%s/catalogs/%s/feeds".formatted(accountId, catalogId),
                LIST_RESPONSE);
    }

    @PostMapping("/accounts/{accountId}/catalogs/{catalogId}/feeds")
    Map<String, Object> createFeed(
            @RequestHeader(HttpHeaders.AUTHORIZATION) String authorization,
            @PathVariable UUID accountId,
            @PathVariable UUID catalogId,
            @RequestBody Map<String, Object> request) {
        return client.post(
                authorization,
                "/api/meta/accounts/%s/catalogs/%s/feeds".formatted(accountId, catalogId),
                request,
                MAP_RESPONSE);
    }

    @PatchMapping("/accounts/{accountId}/catalogs/{catalogId}/feeds/{feedId}")
    Map<String, Object> updateFeed(
            @RequestHeader(HttpHeaders.AUTHORIZATION) String authorization,
            @PathVariable UUID accountId,
            @PathVariable UUID catalogId,
            @PathVariable UUID feedId,
            @RequestBody Map<String, Object> request) {
        return client.patch(
                authorization,
                "/api/meta/accounts/%s/catalogs/%s/feeds/%s".formatted(accountId, catalogId, feedId),
                request,
                MAP_RESPONSE);
    }

    @PostMapping("/accounts/{accountId}/catalogs/{catalogId}/feeds/{feedId}/sync")
    Map<String, Object> syncFeed(
            @RequestHeader(HttpHeaders.AUTHORIZATION) String authorization,
            @PathVariable UUID accountId,
            @PathVariable UUID catalogId,
            @PathVariable UUID feedId) {
        return client.post(
                authorization,
                "/api/meta/accounts/%s/catalogs/%s/feeds/%s/sync".formatted(accountId, catalogId, feedId),
                null,
                MAP_RESPONSE);
    }

    @DeleteMapping("/accounts/{accountId}/catalogs/{catalogId}/feeds/{feedId}")
    Map<String, Object> deleteFeed(
            @RequestHeader(HttpHeaders.AUTHORIZATION) String authorization,
            @PathVariable UUID accountId,
            @PathVariable UUID catalogId,
            @PathVariable UUID feedId) {
        return client.delete(
                authorization,
                "/api/meta/accounts/%s/catalogs/%s/feeds/%s".formatted(accountId, catalogId, feedId),
                MAP_RESPONSE);
    }

    @GetMapping("/accounts/{accountId}/catalogs/{catalogId}/feeds/{feedId}/uploads")
    List<Map<String, Object>> feedUploads(
            @RequestHeader(HttpHeaders.AUTHORIZATION) String authorization,
            @PathVariable UUID accountId,
            @PathVariable UUID catalogId,
            @PathVariable UUID feedId) {
        return client.get(
                authorization,
                "/api/meta/accounts/%s/catalogs/%s/feeds/%s/uploads".formatted(accountId, catalogId, feedId),
                LIST_RESPONSE);
    }

    @PostMapping("/accounts/{accountId}/catalogs/{catalogId}/feeds/{feedId}/uploads/poll")
    List<Map<String, Object>> pollFeedUploads(
            @RequestHeader(HttpHeaders.AUTHORIZATION) String authorization,
            @PathVariable UUID accountId,
            @PathVariable UUID catalogId,
            @PathVariable UUID feedId) {
        return client.post(
                authorization,
                "/api/meta/accounts/%s/catalogs/%s/feeds/%s/uploads/poll".formatted(accountId, catalogId, feedId),
                null,
                LIST_RESPONSE);
    }

    @GetMapping("/accounts/{accountId}/catalogs/{catalogId}/products")
    List<Map<String, Object>> products(
            @RequestHeader(HttpHeaders.AUTHORIZATION) String authorization,
            @PathVariable UUID accountId,
            @PathVariable UUID catalogId) {
        return client.get(
                authorization,
                "/api/meta/accounts/%s/catalogs/%s/products".formatted(accountId, catalogId),
                LIST_RESPONSE);
    }

    @PostMapping("/accounts/{accountId}/catalogs/{catalogId}/products")
    Map<String, Object> createProduct(
            @RequestHeader(HttpHeaders.AUTHORIZATION) String authorization,
            @PathVariable UUID accountId,
            @PathVariable UUID catalogId,
            @RequestBody Map<String, Object> request) {
        return client.post(
                authorization,
                "/api/meta/accounts/%s/catalogs/%s/products".formatted(accountId, catalogId),
                request,
                MAP_RESPONSE);
    }

    @GetMapping("/accounts/{accountId}/catalogs/{catalogId}/products/batches")
    List<Map<String, Object>> productBatches(
            @RequestHeader(HttpHeaders.AUTHORIZATION) String authorization,
            @PathVariable UUID accountId,
            @PathVariable UUID catalogId) {
        return client.get(
                authorization,
                "/api/meta/accounts/%s/catalogs/%s/products/batches".formatted(accountId, catalogId),
                LIST_RESPONSE);
    }

    @PostMapping("/accounts/{accountId}/catalogs/{catalogId}/products/batch")
    Map<String, Object> mutateProductsBatch(
            @RequestHeader(HttpHeaders.AUTHORIZATION) String authorization,
            @PathVariable UUID accountId,
            @PathVariable UUID catalogId,
            @RequestBody Map<String, Object> request) {
        return client.post(
                authorization,
                "/api/meta/accounts/%s/catalogs/%s/products/batch".formatted(accountId, catalogId),
                request,
                MAP_RESPONSE);
    }

    @PatchMapping("/accounts/{accountId}/catalogs/{catalogId}/products/{productId}")
    Map<String, Object> updateProduct(
            @RequestHeader(HttpHeaders.AUTHORIZATION) String authorization,
            @PathVariable UUID accountId,
            @PathVariable UUID catalogId,
            @PathVariable UUID productId,
            @RequestBody Map<String, Object> request) {
        return client.patch(
                authorization,
                "/api/meta/accounts/%s/catalogs/%s/products/%s".formatted(accountId, catalogId, productId),
                request,
                MAP_RESPONSE);
    }

    @PostMapping("/accounts/{accountId}/catalogs/{catalogId}/products/{productId}/sync")
    Map<String, Object> syncProduct(
            @RequestHeader(HttpHeaders.AUTHORIZATION) String authorization,
            @PathVariable UUID accountId,
            @PathVariable UUID catalogId,
            @PathVariable UUID productId) {
        return client.post(
                authorization,
                "/api/meta/accounts/%s/catalogs/%s/products/%s/sync".formatted(accountId, catalogId, productId),
                null,
                MAP_RESPONSE);
    }

    @DeleteMapping("/accounts/{accountId}/catalogs/{catalogId}/products/{productId}")
    Map<String, Object> deleteProduct(
            @RequestHeader(HttpHeaders.AUTHORIZATION) String authorization,
            @PathVariable UUID accountId,
            @PathVariable UUID catalogId,
            @PathVariable UUID productId) {
        return client.delete(
                authorization,
                "/api/meta/accounts/%s/catalogs/%s/products/%s".formatted(accountId, catalogId, productId),
                MAP_RESPONSE);
    }

    @PostMapping("/accounts/{accountId}/quality/snapshots")
    Map<String, Object> ingestQualitySnapshot(
            @RequestHeader(HttpHeaders.AUTHORIZATION) String authorization,
            @PathVariable UUID accountId,
            @RequestBody Map<String, Object> request) {
        return client.post(
                authorization,
                "/api/meta/accounts/%s/quality/snapshots".formatted(accountId),
                request,
                MAP_RESPONSE);
    }

    @PostMapping("/accounts/{accountId}/quality/refresh")
    Map<String, Object> refreshQuality(
            @RequestHeader(HttpHeaders.AUTHORIZATION) String authorization,
            @PathVariable UUID accountId,
            @RequestBody(required = false) Map<String, Object> request) {
        return client.post(authorization, "/api/meta/accounts/%s/quality/refresh".formatted(accountId),
                request == null ? Map.of() : request, MAP_RESPONSE);
    }

    @PostMapping("/accounts/{accountId}/quality/cohorts")
    Map<String, Object> ingestQualityCohort(
            @RequestHeader(HttpHeaders.AUTHORIZATION) String authorization,
            @PathVariable UUID accountId,
            @RequestBody Map<String, Object> request) {
        return client.post(
                authorization,
                "/api/meta/accounts/%s/quality/cohorts".formatted(accountId),
                request,
                MAP_RESPONSE);
    }

    @PostMapping("/accounts/{accountId}/conversions/events")
    Map<String, Object> sendConversionEvent(
            @RequestHeader(HttpHeaders.AUTHORIZATION) String authorization,
            @PathVariable UUID accountId,
            @RequestBody Map<String, Object> request) {
        return client.post(
                authorization,
                "/api/meta/accounts/%s/conversions/events".formatted(accountId),
                request,
                MAP_RESPONSE);
    }

    @PostMapping("/accounts/{accountId}/conversions/events/batch")
    List<Map<String, Object>> sendConversionBatch(
            @RequestHeader(HttpHeaders.AUTHORIZATION) String authorization,
            @PathVariable UUID accountId,
            @RequestBody Map<String, Object> request) {
        return client.post(
                authorization,
                "/api/meta/accounts/%s/conversions/events/batch".formatted(accountId),
                request,
                LIST_RESPONSE);
    }

    @PostMapping("/accounts/{accountId}/conversions/offline-events")
    Map<String, Object> sendOfflineConversionEvent(
            @RequestHeader(HttpHeaders.AUTHORIZATION) String authorization,
            @PathVariable UUID accountId,
            @RequestBody Map<String, Object> request) {
        return client.post(
                authorization,
                "/api/meta/accounts/%s/conversions/offline-events".formatted(accountId),
                request,
                MAP_RESPONSE);
    }

    @PostMapping("/accounts/{accountId}/conversions/offline-events/batch")
    List<Map<String, Object>> sendOfflineConversionBatch(
            @RequestHeader(HttpHeaders.AUTHORIZATION) String authorization,
            @PathVariable UUID accountId,
            @RequestBody Map<String, Object> request) {
        return client.post(
                authorization,
                "/api/meta/accounts/%s/conversions/offline-events/batch".formatted(accountId),
                request,
                LIST_RESPONSE);
    }

    @GetMapping("/accounts/{accountId}/conversions/deduplication")
    Map<String, Object> conversionDeduplication(
            @RequestHeader(HttpHeaders.AUTHORIZATION) String authorization,
            @PathVariable UUID accountId,
            @RequestParam(required = false) Instant from,
            @RequestParam(required = false) Instant to) {
        return client.get(
                authorization,
                "/api/meta/accounts/%s/conversions/deduplication%s".formatted(
                        accountId,
                        query(params("from", from, "to", to))),
                MAP_RESPONSE);
    }

    @PostMapping("/accounts/{accountId}/automation/evaluate")
    List<Map<String, Object>> evaluateAutomation(
            @RequestHeader(HttpHeaders.AUTHORIZATION) String authorization,
            @PathVariable UUID accountId,
            @RequestBody(required = false) Map<String, Object> request) {
        return client.post(
                authorization,
                "/api/meta/accounts/%s/automation/evaluate".formatted(accountId),
                request == null ? Map.of() : request,
                LIST_RESPONSE);
    }

    /** Propozycja z zewnątrz (opinia AI w panelu) — trafia do tej samej kolejki zatwierdzeń. */
    @PostMapping("/accounts/{accountId}/automation/recommendations")
    Map<String, Object> submitRecommendation(
            @RequestHeader(HttpHeaders.AUTHORIZATION) String authorization,
            @PathVariable UUID accountId,
            @RequestBody Map<String, Object> request) {
        return client.post(
                authorization,
                "/api/meta/accounts/%s/automation/recommendations".formatted(accountId),
                request,
                MAP_RESPONSE);
    }

    @GetMapping("/accounts/{accountId}/automation/policies")
    List<Map<String, Object>> automationPolicies(
            @RequestHeader(HttpHeaders.AUTHORIZATION) String authorization,
            @PathVariable UUID accountId) {
        return client.get(
                authorization,
                "/api/meta/accounts/%s/automation/policies".formatted(accountId),
                LIST_RESPONSE);
    }

    @GetMapping("/accounts/{accountId}/automation/policies/{policyId}")
    Map<String, Object> automationPolicy(
            @RequestHeader(HttpHeaders.AUTHORIZATION) String authorization,
            @PathVariable UUID accountId,
            @PathVariable UUID policyId) {
        return client.get(
                authorization,
                "/api/meta/accounts/%s/automation/policies/%s".formatted(accountId, policyId),
                MAP_RESPONSE);
    }

    @PostMapping("/accounts/{accountId}/automation/policies")
    Map<String, Object> createAutomationPolicy(
            @RequestHeader(HttpHeaders.AUTHORIZATION) String authorization,
            @PathVariable UUID accountId,
            @RequestBody Map<String, Object> request) {
        return client.post(
                authorization,
                "/api/meta/accounts/%s/automation/policies".formatted(accountId),
                request == null ? Map.of() : normalizeEmptyStrings(request),
                MAP_RESPONSE);
    }

    @PatchMapping("/accounts/{accountId}/automation/policies/{policyId}")
    Map<String, Object> updateAutomationPolicy(
            @RequestHeader(HttpHeaders.AUTHORIZATION) String authorization,
            @PathVariable UUID accountId,
            @PathVariable UUID policyId,
            @RequestBody Map<String, Object> request) {
        return client.patch(
                authorization,
                "/api/meta/accounts/%s/automation/policies/%s".formatted(accountId, policyId),
                request == null ? Map.of() : normalizeEmptyStrings(request),
                MAP_RESPONSE);
    }

    @PostMapping("/accounts/{accountId}/automation/policies/{policyId}/enable")
    Map<String, Object> enableAutomationPolicy(
            @RequestHeader(HttpHeaders.AUTHORIZATION) String authorization,
            @PathVariable UUID accountId,
            @PathVariable UUID policyId) {
        return client.post(
                authorization,
                "/api/meta/accounts/%s/automation/policies/%s/enable".formatted(accountId, policyId),
                Map.of(),
                MAP_RESPONSE);
    }

    @PostMapping("/accounts/{accountId}/automation/policies/{policyId}/disable")
    Map<String, Object> disableAutomationPolicy(
            @RequestHeader(HttpHeaders.AUTHORIZATION) String authorization,
            @PathVariable UUID accountId,
            @PathVariable UUID policyId) {
        return client.post(
                authorization,
                "/api/meta/accounts/%s/automation/policies/%s/disable".formatted(accountId, policyId),
                Map.of(),
                MAP_RESPONSE);
    }

    @DeleteMapping("/accounts/{accountId}/automation/policies/{policyId}")
    void deleteAutomationPolicy(
            @RequestHeader(HttpHeaders.AUTHORIZATION) String authorization,
            @PathVariable UUID accountId,
            @PathVariable UUID policyId) {
        client.delete(
                authorization,
                "/api/meta/accounts/%s/automation/policies/%s".formatted(accountId, policyId),
                MAP_RESPONSE);
    }

    @GetMapping("/accounts/{accountId}/automation/recommendations")
    List<Map<String, Object>> recommendations(
            @RequestHeader(HttpHeaders.AUTHORIZATION) String authorization,
            @PathVariable UUID accountId,
            @RequestParam(required = false) String status) {
        return client.get(
                authorization,
                "/api/meta/accounts/%s/automation/recommendations%s".formatted(
                        accountId,
                        query(params("status", status))),
                LIST_RESPONSE);
    }

    @GetMapping("/accounts/{accountId}/automation/recommendations/{recommendationId}")
    Map<String, Object> recommendation(
            @RequestHeader(HttpHeaders.AUTHORIZATION) String authorization,
            @PathVariable UUID accountId,
            @PathVariable UUID recommendationId) {
        return client.get(
                authorization,
                "/api/meta/accounts/%s/automation/recommendations/%s".formatted(accountId, recommendationId),
                MAP_RESPONSE);
    }

    @GetMapping("/accounts/{accountId}/automation/recommendations/{recommendationId}/execution")
    Map<String, Object> recommendationExecution(
            @RequestHeader(HttpHeaders.AUTHORIZATION) String authorization,
            @PathVariable UUID accountId,
            @PathVariable UUID recommendationId) {
        return client.get(authorization,
                "/api/meta/accounts/%s/automation/recommendations/%s/execution".formatted(accountId, recommendationId),
                MAP_RESPONSE);
    }

    @PostMapping("/accounts/{accountId}/automation/recommendations/{recommendationId}/execution/recover")
    Map<String, Object> recoverRecommendationExecution(
            @RequestHeader(HttpHeaders.AUTHORIZATION) String authorization,
            @PathVariable UUID accountId, @PathVariable UUID recommendationId) {
        return client.post(authorization,
                "/api/meta/accounts/%s/automation/recommendations/%s/execution/recover".formatted(accountId, recommendationId),
                Map.of(), MAP_RESPONSE);
    }

    @PostMapping("/accounts/{accountId}/automation/recommendations/{recommendationId}/execution/close")
    Map<String, Object> closeRecommendationExecution(
            @RequestHeader(HttpHeaders.AUTHORIZATION) String authorization,
            @PathVariable UUID accountId, @PathVariable UUID recommendationId,
            @RequestBody Map<String,Object> request) {
        return client.post(authorization,
                "/api/meta/accounts/%s/automation/recommendations/%s/execution/close".formatted(accountId, recommendationId),
                request, MAP_RESPONSE);
    }

    @PostMapping("/accounts/{accountId}/automation/recommendations/{recommendationId}/approve")
    Map<String, Object> approveRecommendation(
            @RequestHeader(HttpHeaders.AUTHORIZATION) String authorization,
            @PathVariable UUID accountId,
            @PathVariable UUID recommendationId,
            @RequestBody(required = false) Map<String, Object> request) {
        return client.post(
                authorization,
                "/api/meta/accounts/%s/automation/recommendations/%s/approve".formatted(accountId, recommendationId),
                request == null ? Map.of() : request,
                MAP_RESPONSE);
    }

    @PostMapping("/accounts/{accountId}/automation/recommendations/{recommendationId}/reject")
    Map<String, Object> rejectRecommendation(
            @RequestHeader(HttpHeaders.AUTHORIZATION) String authorization,
            @PathVariable UUID accountId,
            @PathVariable UUID recommendationId,
            @RequestBody(required = false) Map<String, Object> request) {
        return client.post(
                authorization,
                "/api/meta/accounts/%s/automation/recommendations/%s/reject".formatted(accountId, recommendationId),
                request == null ? Map.of() : request,
                MAP_RESPONSE);
    }

    private static MultiValueMap<String, String> params(Object... pairs) {
        MultiValueMap<String, String> params = new LinkedMultiValueMap<>();
        for (int i = 0; i < pairs.length; i += 2) {
            Object value = pairs[i + 1];
            if (value != null && !value.toString().isBlank()) {
                params.add(pairs[i].toString(), value.toString());
            }
        }
        return params;
    }

    private static Map<String, Object> normalizeEmptyStrings(Map<String, Object> request) {
        Map<String, Object> normalized = new LinkedHashMap<>();
        request.forEach((key, value) -> normalized.put(
                key,
                value instanceof String stringValue && stringValue.isBlank() ? null : value
        ));
        return normalized;
    }

    private static Map<String, Object> normalizeFullLaunchRequest(UUID accountId, Map<String, Object> request) {
        if (request == null) {
            return null;
        }
        validateFullLaunchBudgets(request);
        if (!isLegacyLovableLaunchRequest(request)) {
            return withLaunchIdempotencyKey(accountId, request);
        }
        Map<String, Object> normalized = new LinkedHashMap<>(request);
        String campaignName = textOrDefault(request.get("name"), "Meta launch");
        List<Map<String, Object>> adSets = normalizeFullLaunchAdSets(request, campaignName);
        List<Map<String, Object>> creatives = normalizeFullLaunchCreatives(request, campaignName);
        List<Map<String, Object>> ads = normalizeFullLaunchAds(request, campaignName, adSets, creatives);

        if (!adSets.isEmpty()) {
            normalized.put("adSets", adSets);
        }
        if (!creatives.isEmpty()) {
            normalized.put("creatives", creatives);
        }
        if (!ads.isEmpty()) {
            normalized.put("ads", ads);
        }
        normalized.putIfAbsent("preset", "TRAFFIC");
        return withLaunchIdempotencyKey(accountId, normalized);
    }

    private static Map<String, Object> withLaunchIdempotencyKey(UUID accountId, Map<String, Object> request) {
        if (hasText(request.get("idempotencyKey"))) {
            return request;
        }
        Map<String, Object> normalized = new LinkedHashMap<>(request);
        normalized.put("idempotencyKey", launchIdempotencyKey(accountId, normalized));
        return normalized;
    }

    private static String launchIdempotencyKey(UUID accountId, Map<String, Object> request) {
        Map<String, Object> canonicalRequest = new LinkedHashMap<>(request);
        canonicalRequest.remove("idempotencyKey");
        return "lovable-full-launch-" + shortSha256(accountId + ":" + canonicalize(canonicalRequest));
    }

    private static String shortSha256(String value) {
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8));
            return HexFormat.of().formatHex(digest, 0, 12);
        } catch (NoSuchAlgorithmException exception) {
            throw new IllegalStateException("SHA-256 is not available", exception);
        }
    }

    private static String canonicalize(Object value) {
        if (value instanceof Map<?, ?> map) {
            return map.entrySet().stream()
                    .sorted(Comparator.comparing(entry -> String.valueOf(entry.getKey())))
                    .map(entry -> String.valueOf(entry.getKey()) + "=" + canonicalize(entry.getValue()))
                    .reduce("{", (left, right) -> "{".equals(left) ? left + right : left + "," + right) + "}";
        }
        if (value instanceof List<?> list) {
            return list.stream()
                    .map(MetaBffController::canonicalize)
                    .reduce("[", (left, right) -> "[".equals(left) ? left + right : left + "," + right) + "]";
        }
        return String.valueOf(value);
    }

    private static boolean isLegacyLovableLaunchRequest(Map<String, Object> request) {
        return listValue(request.get("creatives")).stream()
                .map(MetaBffController::mapValue)
                .anyMatch(creative -> hasText(creative.get("sourceCreativeId"))
                        && (!hasText(creative.get("name")) || !hasText(creative.get("assetId"))))
                || listValue(request.get("ads")).stream()
                .map(MetaBffController::mapValue)
                .anyMatch(ad -> hasText(ad.get("sourceCreativeId"))
                        && (!hasText(ad.get("adSetName")) || !hasText(ad.get("creativeName"))))
                || listValue(request.get("adSets")).stream()
                .map(MetaBffController::mapValue)
                .anyMatch(adSet -> hasText(adSet.get("country"))
                        && (!hasText(adSet.get("billingEvent"))
                        || !hasText(adSet.get("optimizationGoal"))
                        || !hasText(adSet.get("targetingJson"))));
    }

    private static List<Map<String, Object>> normalizeFullLaunchAdSets(
            Map<String, Object> request,
            String campaignName
    ) {
        List<?> source = listValue(request.get("adSets"));
        if (source.isEmpty()) {
            return List.of();
        }
        List<Map<String, Object>> result = new ArrayList<>();
        for (int i = 0; i < source.size(); i++) {
            Map<?, ?> adSet = mapValue(source.get(i));
            if (adSet.isEmpty()) {
                continue;
            }
            String country = textOrDefault(adSet.get("country"), firstCountry(request));
            String name = textOrDefault(adSet.get("name"), campaignName + " - " + country);
            Map<String, Object> normalized = new LinkedHashMap<>();
            normalized.put("name", name);
            normalized.put("dailyBudget", budgetSubunits(firstPresent(adSet.get("dailyBudget"), request.get("dailyBudget"), 500L)));
            normalized.put("billingEvent", textOrDefault(adSet.get("billingEvent"), "IMPRESSIONS"));
            normalized.put("optimizationGoal", textOrDefault(adSet.get("optimizationGoal"), "LINK_CLICKS"));
            normalized.put(
                    "targetingJson",
                    textOrDefault(adSet.get("targetingJson"), targetingJson(country))
            );
            if (hasText(adSet.get("promotedObjectJson"))) {
                normalized.put("promotedObjectJson", adSet.get("promotedObjectJson"));
            }
            if (hasText(adSet.get("placement"))) {
                normalized.put("placement", adSet.get("placement"));
            }
            result.add(normalized);
        }
        return result;
    }

    private static List<Map<String, Object>> normalizeFullLaunchCreatives(
            Map<String, Object> request,
            String campaignName
    ) {
        List<?> source = listValue(request.get("creatives"));
        if (source.isEmpty()) {
            return List.of();
        }
        List<Map<String, Object>> result = new ArrayList<>();
        for (int i = 0; i < source.size(); i++) {
            Map<?, ?> creative = mapValue(source.get(i));
            if (creative.isEmpty()) {
                continue;
            }
            Object assetId = hasText(creative.get("assetId"))
                    ? creative.get("assetId")
                    : creative.get("sourceCreativeId");
            Map<String, Object> normalized = new LinkedHashMap<>();
            normalized.put("name", textOrDefault(creative.get("name"), campaignName + " - creative " + (i + 1)));
            normalized.put("assetId", assetId);
            normalized.put("headline", textOrDefault(creative.get("headline"), campaignName));
            normalized.put("primaryText", textOrDefault(creative.get("primaryText"), "Sprawdz " + campaignName));
            normalized.put("description", textOrDefault(creative.get("description"), campaignName));
            normalized.put("cta", textOrDefault(creative.get("cta"), "LEARN_MORE"));
            normalized.put("landingUrl", textOrDefault(
                    creative.get("landingUrl"),
                    textOrDefault(request.get("landingUrl"), "https://example.com")
            ));
            normalized.put("format", textOrDefault(creative.get("format"), "SINGLE_IMAGE"));
            if (creative.containsKey("carouselCards")) {
                normalized.put("carouselCards", creative.get("carouselCards"));
            }
            result.add(normalized);
        }
        return result;
    }

    private static List<Map<String, Object>> normalizeFullLaunchAds(
            Map<String, Object> request,
            String campaignName,
            List<Map<String, Object>> adSets,
            List<Map<String, Object>> creatives
    ) {
        List<?> source = listValue(request.get("ads"));
        if (source.isEmpty()) {
            return List.of();
        }
        List<Map<String, Object>> result = new ArrayList<>();
        for (int i = 0; i < source.size(); i++) {
            Map<?, ?> ad = mapValue(source.get(i));
            if (ad.isEmpty()) {
                continue;
            }
            String country = textOrDefault(ad.get("country"), firstCountry(request));
            String creativeName = creativeNameFor(ad.get("creativeName"), ad.get("sourceCreativeId"), creatives, i);
            Map<String, Object> normalized = new LinkedHashMap<>();
            normalized.put("name", textOrDefault(ad.get("name"), campaignName + " - " + country + " - ad " + (i + 1)));
            normalized.put("adSetName", textOrDefault(ad.get("adSetName"), adSetNameFor(country, adSets)));
            normalized.put("creativeName", creativeName);
            result.add(normalized);
        }
        return result;
    }

    private static String adSetNameFor(String country, List<Map<String, Object>> adSets) {
        return adSets.stream()
                .map(adSet -> adSet.get("name"))
                .filter(MetaBffController::hasText)
                .map(Object::toString)
                .filter(name -> name.contains(country))
                .findFirst()
                .or(() -> adSets.stream()
                        .map(adSet -> adSet.get("name"))
                        .filter(MetaBffController::hasText)
                        .map(Object::toString)
                        .findFirst())
                .orElse("Ad set " + country);
    }

    private static String creativeNameFor(
            Object explicitName,
            Object sourceCreativeId,
            List<Map<String, Object>> creatives,
            int index
    ) {
        if (hasText(explicitName)) {
            return explicitName.toString();
        }
        if (hasText(sourceCreativeId)) {
            return creatives.stream()
                    .filter(creative -> sourceCreativeId.equals(creative.get("assetId")))
                    .map(creative -> creative.get("name"))
                    .filter(MetaBffController::hasText)
                    .map(Object::toString)
                    .findFirst()
                    .orElseGet(() -> fallbackCreativeName(creatives, index));
        }
        return fallbackCreativeName(creatives, index);
    }

    private static String fallbackCreativeName(List<Map<String, Object>> creatives, int index) {
        if (creatives.isEmpty()) {
            return "Creative " + (index + 1);
        }
        Object name = creatives.get(Math.min(index, creatives.size() - 1)).get("name");
        return textOrDefault(name, "Creative " + (index + 1));
    }

    private static List<?> listValue(Object value) {
        return value instanceof List<?> list ? list : List.of();
    }

    private static Map<?, ?> mapValue(Object value) {
        return value instanceof Map<?, ?> map ? map : Map.of();
    }

    private static String firstCountry(Map<String, Object> request) {
        List<?> countries = listValue(request.get("countries"));
        if (!countries.isEmpty() && hasText(countries.getFirst())) {
            return countries.getFirst().toString();
        }
        return "PL";
    }

    private static String targetingJson(String country) {
        return "{\"geo_locations\":{\"countries\":[\"" + country + "\"]}}";
    }

    private static String textOrDefault(Object value, String fallback) {
        return hasText(value) ? value.toString() : fallback;
    }

    private static Object firstPresent(Object first, Object second, Object fallback) {
        if (first != null) {
            return first;
        }
        if (second != null) {
            return second;
        }
        return fallback;
    }

    private static long budgetSubunits(Object value) {
        long numeric = parseLong(value, 500L);
        return numeric < 100L ? numeric * 100L : numeric;
    }

    private static void validateFullLaunchBudgets(Map<String, Object> request) {
        List<?> adSets = listValue(request.get("adSets"));
        if (adSets.isEmpty()) {
            validateDailyBudget(firstPresent(null, request.get("dailyBudget"), 500L));
            return;
        }
        for (Object rawAdSet : adSets) {
            Map<?, ?> adSet = mapValue(rawAdSet);
            validateDailyBudget(firstPresent(adSet.get("dailyBudget"), request.get("dailyBudget"), 500L));
        }
    }

    private static void validateDailyBudget(Object value) {
        long subunits = budgetSubunits(value);
        if (subunits < META_MIN_DAILY_BUDGET_SUBUNITS) {
            throw new ResponseStatusException(
                    HttpStatus.BAD_REQUEST,
                    "dailyBudget must be at least 3.70 PLN (370 groszy)");
        }
    }

    private static long parseLong(Object value, long fallback) {
        if (value instanceof Number number) {
            return number.longValue();
        }
        if (value instanceof String text && !text.isBlank()) {
            try {
                return Long.parseLong(text.trim());
            } catch (NumberFormatException _) {
                return fallback;
            }
        }
        return fallback;
    }

    private static String query(MultiValueMap<String, String> params) {
        if (params.isEmpty()) {
            return "";
        }
        return UriComponentsBuilder.newInstance()
                .queryParams(params)
                .build()
                .encode()
                .toUriString();
    }

    private Map<String, Object> safeGetMap(
            String authorization,
            String section,
            List<Map<String, Object>> partialErrors,
            String path) {
        try {
            return client.get(authorization, path, MAP_RESPONSE);
        } catch (RestClientResponseException exception) {
            partialErrors.add(partialError(section, exception));
            return Map.of();
        } catch (MetaAdsExchangeUpstreamException exception) {
            partialErrors.add(partialError(section, exception));
            return Map.of();
        }
    }

    private List<Map<String, Object>> safeGetList(
            String authorization,
            String section,
            List<Map<String, Object>> partialErrors,
            String path) {
        try {
            return client.get(authorization, path, LIST_RESPONSE);
        } catch (RestClientResponseException exception) {
            partialErrors.add(partialError(section, exception));
            return List.of();
        } catch (MetaAdsExchangeUpstreamException exception) {
            partialErrors.add(partialError(section, exception));
            return List.of();
        }
    }

    @SuppressWarnings("unchecked")
    private static List<Map<String, Object>> pageItems(Map<String, Object> page) {
        Object items = page.get("items");
        if (!(items instanceof List<?> list)) {
            return List.of();
        }
        return list.stream()
                .filter(Map.class::isInstance)
                .map(item -> (Map<String, Object>) item)
                .toList();
    }

    private static Map<String, Object> partialError(String section, RestClientResponseException exception) {
        return Map.of(
                "section", section,
                "status", exception.getStatusCode().value(),
                "message", exception.getResponseBodyAsString());
    }

    private static Map<String, Object> partialError(String section, MetaAdsExchangeUpstreamException exception) {
        return Map.of(
                "section", section,
                "status", exception.statusCode().value(),
                "message", exception.body());
    }

    /** meta-ads-exchange: the ad account is in a Meta rate-limit cooldown; page checks carry {@code retryAt}. */
    static final String RATE_LIMITED = "META_RATE_LIMITED";

    private static Map<String, Object> issue(String code, String message) {
        return Map.of("code", code, "message", message);
    }

    private static boolean hasText(Object value) {
        return value != null && !value.toString().isBlank();
    }

    record BudgetChangeRequest(@Positive long dailyBudget) {
    }

    record StatusRequest(@NotBlank String status) {
    }

    record MetaCampaignUpdateRequest(
            String name,
            String status,
            @Positive Long dailyBudget,
            @Positive Long lifetimeBudget,
            @Positive Long spendCap
    ) {

        MetaCampaignUpdateRequest {
            boolean hasAnyField = hasText(name)
                    || hasText(status)
                    || dailyBudget != null
                    || lifetimeBudget != null
                    || spendCap != null;
            if (!hasAnyField) {
                throw new ResponseStatusException(
                        HttpStatus.BAD_REQUEST,
                        "At least one campaign update field is required");
            }
        }

        Map<String, Object> toUpstreamPayload() {
            Map<String, Object> payload = new LinkedHashMap<>();
            putIfPresent(payload, "name", name);
            putIfPresent(payload, "status", status);
            putIfPresent(payload, "dailyBudget", dailyBudget);
            putIfPresent(payload, "lifetimeBudget", lifetimeBudget);
            putIfPresent(payload, "spendCap", spendCap);
            return payload;
        }

        private static void putIfPresent(Map<String, Object> payload, String key, String value) {
            if (hasText(value)) {
                payload.put(key, value.trim());
            }
        }

        private static void putIfPresent(Map<String, Object> payload, String key, Long value) {
            if (value != null) {
                payload.put(key, value);
            }
        }
    }

    record MetaAccountCreateRequest(
            @NotBlank String name,
            @NotBlank String metaAccountId,
            String businessId,
            String currency,
            String timezone,
            String pixelId,
            String pageId,
            @NotBlank String accessToken
    ) {

        Map<String, Object> toUpstreamPayload() {
            Map<String, Object> payload = new LinkedHashMap<>();
            payload.put("name", name.trim());
            payload.put("metaAccountId", normalizeMetaAccountId(metaAccountId));
            putIfPresent(payload, "businessId", businessId);
            putIfPresent(payload, "currency", currency);
            putIfPresent(payload, "timezone", timezone);
            putIfPresent(payload, "pixelId", pixelId);
            putIfPresent(payload, "pageId", pageId);
            payload.put("accessToken", accessToken.trim());
            return payload;
        }

        private static String normalizeMetaAccountId(String value) {
            String trimmed = value.replaceAll("\\s+", "").trim();
            return trimmed.startsWith("act_") ? trimmed : "act_" + trimmed;
        }

        private static void putIfPresent(Map<String, Object> payload, String key, String value) {
            if (value != null && !value.isBlank()) {
                payload.put(key, value.trim());
            }
        }
    }

    record MetaDiscoveryRequest(@NotBlank String accessToken) {

        Map<String, Object> toUpstreamPayload() {
            return Map.of("accessToken", accessToken.trim());
        }
    }

    record MetaAdUpdateRequest(
            String name,
            String status,
            String primaryText,
            String headline,
            String description,
            String linkUrl,
            String callToActionType
    ) {

        MetaAdUpdateRequest {
            boolean hasAnyField = hasText(name)
                    || hasText(status)
                    || hasText(primaryText)
                    || hasText(headline)
                    || hasText(description)
                    || hasText(linkUrl)
                    || hasText(callToActionType);
            if (!hasAnyField) {
                throw new ResponseStatusException(
                        HttpStatus.BAD_REQUEST,
                        "At least one ad update field is required");
            }
        }

        Map<String, Object> toUpstreamPayload() {
            Map<String, Object> payload = new LinkedHashMap<>();
            putIfPresent(payload, "name", name);
            putIfPresent(payload, "status", status);
            putIfPresent(payload, "primaryText", primaryText);
            putIfPresent(payload, "headline", headline);
            putIfPresent(payload, "description", description);
            putIfPresent(payload, "linkUrl", linkUrl);
            putIfPresent(payload, "callToActionType", callToActionType);
            return payload;
        }

        private static void putIfPresent(Map<String, Object> payload, String key, String value) {
            if (hasText(value)) {
                payload.put(key, value.trim());
            }
        }
    }

    record MetaAccountUpdateRequest(
            @NotBlank String name,
            @NotBlank String metaAccountId,
            String businessId,
            String currency,
            String timezone,
            String pixelId,
            String pageId,
            String accessToken
    ) {

        Map<String, Object> toUpstreamPayload() {
            Map<String, Object> payload = new LinkedHashMap<>();
            payload.put("name", name.trim());
            payload.put("metaAccountId", normalizeMetaAccountId(metaAccountId));
            putIfPresent(payload, "businessId", businessId);
            putIfPresent(payload, "currency", currency);
            putIfPresent(payload, "timezone", timezone);
            putIfPresent(payload, "pixelId", pixelId);
            putIfPresent(payload, "pageId", pageId);
            putIfPresent(payload, "accessToken", accessToken);
            return payload;
        }

        private static String normalizeMetaAccountId(String value) {
            String trimmed = value.replaceAll("\\s+", "").trim();
            return trimmed.startsWith("act_") ? trimmed : "act_" + trimmed;
        }

        private static void putIfPresent(Map<String, Object> payload, String key, String value) {
            if (value != null && !value.isBlank()) {
                payload.put(key, value.trim());
            }
        }
    }
}
