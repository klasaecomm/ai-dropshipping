package dev.aidropshipping.metaadsexchange.meta.application;

import com.facebook.ads.sdk.APIException;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import dev.aidropshipping.metaadsexchange.meta.persistence.*;
import dev.aidropshipping.metaadsexchange.web.dto.MetaFullLaunchRequest;
import java.time.Instant;
import java.util.*;

/** Fresh, observational comparison. It never authorizes retry or resolves an uncertain write. */
@Service
@RequiredArgsConstructor
@Transactional(propagation = Propagation.NOT_SUPPORTED)
public class MetaLaunchVerificationService {
    private final MetaAccountRepository accounts;
    private final MetaFullLaunchRequestRepository launches;
    private final MetaOperationJournal journal;
    private final MetaAccountCampaignManagementService provider;
    private final ObjectMapper json;
    private final MetaApiRateLimiter rateLimiter;

    public Report verify(UUID accountId, String owner, UUID requestId) throws APIException {
        var account = account(accountId, owner);
        var row = launch(accountId, owner, requestId);
        String physicalAccount = account.getMetaAccountId();
        if (row.getExecutionMetaAccountId() != null && !row.getExecutionMetaAccountId().equals(physicalAccount))
            throw new IllegalStateException("Konto Meta zmieniło się od przyjęcia zlecenia. Wybierz pierwotne konto przed sprawdzeniem.");
        var steps = journal.list(accountId, owner, "full-launch:" + requestId);
        List<Difference> differences = new ArrayList<>();
        String campaignId = row.getMetaCampaignId();
        for (var step : steps) {
            if (!"COMPLETED".equals(step.status())) {
                differences.add(new Difference("UNCONFIRMED_OPERATION", step.stepKey(), step.targetId(), null,
                        "Brak potwierdzenia operacji. Odczyt listy obiektów nie rozstrzyga jej wyniku."));
            } else if ("FULL_LAUNCH_CAMPAIGN_CREATE".equals(step.operation())) {
                if (campaignId == null) campaignId = step.targetId();
                else compare(differences, "RECEIPT_CONFLICT", "campaign", campaignId, step.targetId(), "Zapis kampanii różni się od potwierdzenia operacji.");
            }
        }
        if (campaignId == null || campaignId.isBlank())
            throw new IllegalStateException("Brak potwierdzonego identyfikatora kampanii. Nie można odnaleźć właściwej kampanii wyłącznie po nazwie.");
        MetaFullLaunchRequest payload;
        Map<String,String> sets, creatives;
        List<String> adIds;
        try {
            payload = json.readValue(row.getPayloadJson(), MetaFullLaunchRequest.class);
            sets = readMap(row.getMetaAdSetIdsJson());
            creatives = readMap(row.getMetaCreativeIdsJson());
            adIds = row.getMetaAdIdsJson() == null ? List.of() : json.readValue(row.getMetaAdIdsJson(), new TypeReference<List<String>>() {});
            if (payload.adSets() == null || payload.creatives() == null || payload.ads() == null || adIds == null
                    || payload.adSets().stream().anyMatch(Objects::isNull)
                    || payload.creatives().stream().anyMatch(Objects::isNull)
                    || payload.ads().stream().anyMatch(Objects::isNull))
                throw new IllegalArgumentException("Missing launch data");
        } catch (Exception e) {
            throw new IllegalStateException("Nie można odczytać zapisanej treści zlecenia. Sprawdzenie wymaga pełnego zapisu identyfikatorów.");
        }
        for (var step : steps) {
            if (!"COMPLETED".equals(step.status()) || "FULL_LAUNCH_CAMPAIGN_CREATE".equals(step.operation())) continue;
            String savedId = null;
            try {
                String[] key = step.stepKey().split(":", -1);
                if (key.length == 5 && "status".equals(key[0]) && Integer.parseInt(key[1]) >= 0
                        && Set.of("ACTIVE", "PAUSED").contains(key[2])
                        && step.operation().equals("FULL_LAUNCH_" + key[3] + "_" + key[2])) {
                    savedId = switch (key[3]) {
                        case "CAMPAIGN" -> key[4].equals(campaignId) ? campaignId : null;
                        case "ADSET" -> sets.containsValue(key[4]) ? key[4] : null;
                        case "AD" -> adIds.contains(key[4]) ? key[4] : null;
                        default -> null;
                    };
                } else {
                int index = Integer.parseInt(key[1]);
                savedId = switch (step.operation()) {
                    case "FULL_LAUNCH_ADSET_CREATE" -> "adset".equals(key[0]) ? sets.get(trim(payload.adSets().get(index).name())) : null;
                    case "FULL_LAUNCH_CREATIVE_CREATE" -> "creative".equals(key[0]) ? creatives.get(trim(payload.creatives().get(index).name())) : null;
                    case "FULL_LAUNCH_AD_CREATE" -> "ad".equals(key[0]) ? adIds.get(index) : null;
                    default -> null;
                };
                if (key.length != 2) savedId = null;
                }
            } catch (RuntimeException ignored) { /* An invalid receipt cannot confirm a stored object. */ }
            compare(differences, "RECEIPT_CONFLICT", step.stepKey(), savedId, step.targetId(), "Identyfikator w zleceniu nie odpowiada potwierdzeniu operacji.");
        }
        Instant startedAt = Instant.now();
        // These methods read Meta directly and enforce physical-account ownership, not the panel cache.
        final String targetCampaignId = campaignId;
        var snapshot = rateLimiter.withLaunchReadPacing(() -> new MetaCampaignDetailsRefreshResult(
                provider.getCampaign(accountId, owner, targetCampaignId),
                provider.listCampaignAdSets(accountId, owner, targetCampaignId),
                provider.listCampaignAds(accountId, owner, targetCampaignId)));
        var campaign = snapshot.campaign();
        var actualSets = snapshot.adSets();
        var actualAds = snapshot.ads();
        List<ObservedObject> objects = new ArrayList<>();
        objects.add(new ObservedObject("CAMPAIGN", campaign.id(), campaign.name(), campaign.status(), campaign.effectiveStatus(), null, null));
        compare(differences, "CAMPAIGN_ID", "campaign", campaignId, campaign.id(), "Odczytano inny identyfikator kampanii.");
        String expectedStatus = Boolean.TRUE.equals(payload.publish()) ? "ACTIVE" : "PAUSED";
        compare(differences, "STATUS", campaignId, expectedStatus, campaign.status(), "Status kampanii różni się od dyspozycji zapisanej w zleceniu.");
        for (var set : actualSets) {
            objects.add(new ObservedObject("ADSET", set.id(), set.name(), set.status(), set.effectiveStatus(), set.campaignId(), null));
            compare(differences, "CAMPAIGN_LINK", set.id(), campaignId, set.campaignId(), "Zestaw wskazuje inną kampanię.");
            if (!sets.containsValue(set.id())) differences.add(new Difference("UNRECORDED_ADSET", set.id(), null, set.id(), "Zestaw nie ma identyfikatora w zapisie zlecenia."));
            else compare(differences, "STATUS", set.id(), expectedStatus, set.status(), "Status zestawu różni się od dyspozycji zapisanej w zleceniu.");
        }
        for (var expected : payload.adSets()) {
            String id = sets.get(trim(expected.name()));
            if (id == null || actualSets.stream().noneMatch(s -> id.equals(s.id())))
                differences.add(new Difference("MISSING_ADSET", expected.name(), id, null, "Nie potwierdzono zapisanego zestawu w tej kampanii."));
        }
        for (var ad : actualAds) {
            objects.add(new ObservedObject("AD", ad.id(), ad.name(), ad.status(), ad.effectiveStatus(), ad.adSetId(), ad.creativeId()));
            compare(differences, "CAMPAIGN_LINK", ad.id(), campaignId, ad.campaignId(), "Reklama wskazuje inną kampanię.");
            int index = adIds.indexOf(ad.id());
            if (index < 0 || index >= payload.ads().size()) {
                differences.add(new Difference("UNRECORDED_AD", ad.id(), null, ad.id(), "Reklama nie ma przypisania w zapisie zlecenia."));
                continue;
            }
            var expected = payload.ads().get(index);
            compare(differences, "ADSET_LINK", ad.id(), sets.get(trim(expected.adSetName())), ad.adSetId(), "Reklama wskazuje inny zestaw niż zapisano w zleceniu.");
            compare(differences, "CREATIVE_LINK", ad.id(), creatives.get(trim(expected.creativeName())), ad.creativeId(), "Reklama wskazuje inną kreację niż zapisano w zleceniu.");
            compare(differences, "STATUS", ad.id(), expectedStatus, ad.status(), "Status reklamy różni się od dyspozycji zapisanej w zleceniu.");
        }
        for (int i = 0; i < payload.ads().size(); i++) {
            String id = i < adIds.size() ? adIds.get(i) : null;
            if (id == null || actualAds.stream().noneMatch(a -> id.equals(a.id())))
                differences.add(new Difference("MISSING_AD", payload.ads().get(i).name(), id, null, "Nie potwierdzono zapisanej reklamy w tej kampanii."));
        }
        if (new HashSet<>(adIds).size() != adIds.size() || adIds.size() != payload.ads().size()
                || new HashSet<>(sets.values()).size() != sets.size() || new HashSet<>(creatives.values()).size() != creatives.size()
                || sets.size() != payload.adSets().size() || creatives.size() != payload.creatives().size())
            differences.add(new Difference("INCOMPLETE_RECORD", "launch", null, null, "Liczba zapisanych identyfikatorów nie odpowiada treści zlecenia."));
        if (row.getExecutionMetaAccountId() == null)
            differences.add(new Difference("LEGACY_ACCOUNT", "launch", null, physicalAccount, "Obiekty odczytano z tego konta, ale starsze zlecenie nie ma zapisanego konta wykonania. Nie przypisano go automatycznie."));
        var current = launch(accountId, owner, requestId);
        if (!Objects.equals(row.getUpdatedAt(), current.getUpdatedAt())
                || !Objects.equals(row.getPayloadJson(), current.getPayloadJson())
                || !Objects.equals(physicalAccount, account(accountId, owner).getMetaAccountId())
                || !steps.equals(journal.list(accountId, owner, "full-launch:" + requestId)))
            differences.add(new Difference("CHANGED_DURING_READ", "launch", null, null, "Zapis zlecenia lub konto zmieniły się podczas odczytu. Sprawdź ponownie."));
        return new Report(requestId, startedAt, Instant.now(), physicalAccount, Boolean.TRUE.equals(payload.publish()),
                List.copyOf(objects), List.copyOf(differences));
    }

    private MetaAccountEntity account(UUID id, String owner) {
        return accounts.findByIdAndOwnerUserId(id, owner).orElseThrow(() -> new MetaResourceNotFoundException("Meta account not found"));
    }
    private MetaFullLaunchRequestEntity launch(UUID accountId, String owner, UUID id) {
        return launches.findById(id).filter(r -> owner.equals(r.getOwnerUserId()) && accountId.equals(r.getMetaAccountId()))
                .orElseThrow(() -> new MetaResourceNotFoundException("Meta full launch request not found"));
    }
    private Map<String,String> readMap(String value) throws Exception {
        if (value == null) return Map.of();
        return Objects.requireNonNull(json.readValue(value, new TypeReference<Map<String,String>>() {}));
    }
    private static String trim(String value) { return value == null ? null : value.trim(); }
    private static void compare(List<Difference> differences, String code, String objectId, String expected, String actual, String message) {
        if (expected == null || !expected.equals(actual)) differences.add(new Difference(code, objectId, expected, actual, message));
    }
    public record Difference(String code, String objectId, String expected, String actual, String message) {}
    public record ObservedObject(String type, String id, String name, String status, String effectiveStatus, String parentId, String creativeId) {}
    public record Report(UUID requestId, Instant startedAt, Instant observedAt, String physicalAccountId, boolean requestedPublish,
                         List<ObservedObject> objects, List<Difference> differences) {}
}
