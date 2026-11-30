package dev.aidropshipping.metaadsexchange.meta.application;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAccountEntity;

import java.util.*;

@Service
@RequiredArgsConstructor
public class MetaCountryCopyService {
    private final MetaGraphApiClient graph;
    private final MetaTokenEncryptionService encryption;
    private final ObjectMapper mapper;
    private final MetaOperationJournal journal;
    private final MetaCampaignCopyLineage lineage;

    /** Recover only recorded copies through fresh GETs; never find or create copies by name. */
    public List<String> verifyRecordedCopies(MetaAdsCommand command, MetaAccountEntity account,
                                              List<MetaOperationJournal.Step> steps) {
        if (command.sourceCampaignId() == null || command.countryCodes() == null || command.countryCodes().isEmpty())
            throw new IllegalStateException("Brakuje źródła lub krajów zapisanej ekspansji.");
        String source = identifier(command.sourceCampaignId());
        String token = encryption.decrypt(account.getEncryptedAccessToken());
        var sourceSets = children(account, source, "adsets", token, false);
        var sourceAds = children(account, source, "ads", token, false);
        validateHierarchy(sourceSets, sourceAds);
        if (sourceSets.isEmpty() || sourceAds.isEmpty()) throw new IllegalStateException("Nie potwierdzono pełnej hierarchii źródła kopii.");
        var targets = new ArrayList<String>();
        var usedSteps = new HashSet<UUID>();
        for (String country : command.countryCodes().stream().map(MetaManagementWriteValidator::countryCode).distinct().toList()) {
            var copies = steps.stream().filter(s -> ("copy:" + country).equals(s.stepKey())
                    && "CAMPAIGN_COPY".equals(s.operation()) && country.equals(s.country())
                    && "COMPLETED".equals(s.status()) && s.targetId() != null).toList();
            if (copies.size() != 1) throw new IllegalStateException("Nie potwierdzono identyfikatora kopii dla kraju " + country + ".");
            var receipt = copies.getFirst();
            String copied = identifier(receipt.targetId());
            if (targets.contains(copied)) throw new IllegalStateException("Kraje wskazują tę samą kopię kampanii.");
            verifyCampaign(account, copied, source, token);
            var sets = children(account, copied, "adsets", token, true);
            var ads = children(account, copied, "ads", token, true);
            validateCopy(sourceSets, sourceAds, sets, ads);
            if (sets.isEmpty() || ads.isEmpty()) throw new IllegalStateException("Kopia nie ma pełnej hierarchii reklam.");
            Set<String> origins = new HashSet<>();
            for (var set : sets.values()) {
                String id = id(set, "id");
                if (!origins.add(id(set,"source_adset_id")) || !"PAUSED".equals(id(set,"status"))
                        || !hasOnlyCountry(set.path("targeting").path("geo_locations"), country))
                    throw new IllegalStateException("Nie potwierdzono pauzy i kraju skopiowanego zestawu.");
                var updates = steps.stream().filter(s -> ("country:" + country + ":" + id).equals(s.stepKey())
                        && "ADSET_COUNTRY".equals(s.operation()) && country.equals(s.country()) && id.equals(s.targetId())).toList();
                if (updates.size() != 1) throw new IllegalStateException("Brakuje zapisu ustawienia kraju zestawu.");
                usedSteps.add(updates.getFirst().id());
            }
            origins.clear();
            for (var ad : ads.values())
                if (!origins.add(id(ad,"source_ad_id")) || !"PAUSED".equals(id(ad,"status")))
                    throw new IllegalStateException("Nie potwierdzono powiązania i pauzy skopiowanej reklamy.");
            usedSteps.add(receipt.id());targets.add(copied);
        }
        if (steps.size() != usedSteps.size()) throw new IllegalStateException("Dziennik zawiera dodatkowe nierozliczone kroki ekspansji.");
        return List.copyOf(targets);
    }

    MetaAdManagementResult copy(MetaAdsCommand command, MetaAccountEntity account, List<String> countries) {
        String token = encryption.decrypt(account.getEncryptedAccessToken());
        List<String> copies = new ArrayList<>();
        try {
            String source = identifier(command.sourceCampaignId());
            var sourceSets = children(account,source,"adsets",token,false);
            var sourceAds = children(account,source,"ads",token,false);
            validateHierarchy(sourceSets,sourceAds);
            if (sourceSets.isEmpty() || sourceAds.isEmpty()) throw new IllegalStateException("Source campaign has no complete ad hierarchy to copy");
            for (String country : countries) {
                Map<String,Object> request = Map.of("sourceCampaignId",source,"deep_copy",true,"status_option","PAUSED");
                String copied = journal.perform(command,"copy:"+country,"CAMPAIGN_COPY",country,null,request,() -> {
                    JsonNode response = parse(graph.postWithLocalWait(account,"automation.country-expansion.campaign.copy",
                            "/"+source+"/copies",token,Map.of("deep_copy",true,"status_option","PAUSED")));
                    return id(response,response.hasNonNull("copied_campaign_id")?"copied_campaign_id":"id");
                });
                copies.add(copied); // Keep the receipt even if the first subsequent read or retargeting fails.
                verifyCampaign(account,copied,source,token);
                lineage.recordVerifiedCopy(command,copied,source);
                var copiedSets = children(account,copied,"adsets",token,true);
                var copiedAds = children(account,copied,"ads",token,true);
                validateCopy(sourceSets,sourceAds,copiedSets,copiedAds);
                Map<String,Map<String,Object>> targeting = new LinkedHashMap<>();
                for (var set : copiedSets.values()) targeting.put(id(set,"id"),targeting(set.get("targeting"),country));
                for (var entry : targeting.entrySet()) {
                    String target = entry.getKey();
                    Map<String,Object> payload = Map.of("targeting",entry.getValue(),"status","PAUSED");
                    journal.perform(command,"country:"+country+":"+target,"ADSET_COUNTRY",country,target,payload,() -> {
                        var response = parse(graph.postWithLocalWait(account,"automation.country-expansion.adset.update","/"+target,token,payload));
                        if (!response.path("success").isBoolean() || !response.path("success").booleanValue())
                            throw new IllegalStateException("Meta did not confirm the copied ad set update");
                        return target;
                    });
                }
                var verifiedSets = children(account,copied,"adsets",token,true);
                var verifiedAds = children(account,copied,"ads",token,true);
                verifyCampaign(account,copied,source,token);
                validateCopy(sourceSets,sourceAds,verifiedSets,verifiedAds);
                if (!verifiedSets.keySet().equals(targeting.keySet())) throw new IllegalStateException("Copied ad hierarchy changed during retargeting");
                for (var set : verifiedSets.values()) {
                    if (!"PAUSED".equals(id(set,"status")) || !hasOnlyCountry(set.path("targeting").path("geo_locations"),country))
                        throw new IllegalStateException("Copied ad set does not have the confirmed paused country targeting");
                }
            }
            return MetaAdManagementResult.completed("Winner campaign copied to countries with paused status",String.join(",",copies));
        } catch (RuntimeException exception) {
            String message = exception.getMessage() == null ? "Country copy has no confirmed outcome" : exception.getMessage();
            if (token != null && !token.isEmpty()) message=message.replace(token,"[redacted]");
            return MetaAdManagementResult.failed(message,copies.isEmpty()?null:String.join(",",copies));
        }
    }

    private void verifyCampaign(MetaAccountEntity account,String campaign,String source,String token) {
        var row = parse(graph.getWithLocalWait(account,"automation.country-expansion.campaign.verify","/"+identifier(campaign),token,
                Map.of("fields","id,account_id,source_campaign_id,status")));
        if (!campaign.equals(id(row,"id")) || !sameAccount(account,id(row,"account_id"))
                || !source.equals(id(row,"source_campaign_id")) || !"PAUSED".equals(id(row,"status")))
            throw new IllegalStateException("Copied campaign does not match the paused source and account");
    }

    private Map<String,JsonNode> children(MetaAccountEntity account,String campaign,String edge,String token,boolean copied) {
        String fields = "adsets".equals(edge)?"id,account_id,campaign_id,targeting,status":"id,account_id,campaign_id,adset_id,status";
        if (copied) fields += "adsets".equals(edge)?",source_adset_id":",source_ad_id";
        Map<String,JsonNode> result = new LinkedHashMap<>();
        Set<String> cursors = new HashSet<>();
        String after = null;
        do {
            Map<String,Object> query = new LinkedHashMap<>();query.put("fields",fields);query.put("limit",100);
            if (after != null) query.put("after",after);
            JsonNode response = parse(graph.getWithLocalWait(account,"automation.country-expansion."+edge+".get",
                    "/"+identifier(campaign)+"/"+edge,token,query));
            if (!response.path("data").isArray()) throw new IllegalStateException("Meta returned an incomplete campaign hierarchy");
            for (JsonNode row : response.get("data")) {
                String child = id(row,"id");
                if (!campaign.equals(id(row,"campaign_id")) || !sameAccount(account,id(row,"account_id")))
                    throw new IllegalStateException("Meta returned a child outside the copied campaign and account");
                if (result.putIfAbsent(child,row)!=null) throw new IllegalStateException("Meta returned duplicate campaign children");
                if (!Set.of("ACTIVE","PAUSED").contains(id(row,"status")))
                    throw new IllegalStateException("Country copy requires active or paused campaign children");
                if ("adsets".equals(edge) && !row.path("targeting").isObject())
                    throw new IllegalStateException("Copied ad set targeting is missing");
            }
            JsonNode paging = response.path("paging");
            // Only use an opaque cursor on the fixed edge. Never send credentials to a provider-supplied next URL.
            if (paging.hasNonNull("next")) {
                JsonNode cursor = paging.path("cursors").path("after");
                if (!cursor.isTextual() || cursor.asText().isBlank() || cursor.asText().length()>2048 || !cursors.add(cursor.asText()))
                    throw new IllegalStateException("Meta campaign pagination is incomplete or cyclic");
                after = cursor.asText();
            } else after = null;
        } while (after != null);
        return result;
    }

    private void validateHierarchy(Map<String,JsonNode> sets,Map<String,JsonNode> ads) {
        for (var ad : ads.values()) if (!sets.containsKey(id(ad,"adset_id")))
            throw new IllegalStateException("Copied ad does not belong to a known ad set");
    }

    private void validateCopy(Map<String,JsonNode> sourceSets,Map<String,JsonNode> sourceAds,
                              Map<String,JsonNode> sets,Map<String,JsonNode> ads) {
        validateHierarchy(sets,ads);
        Set<String> origins = new HashSet<>();
        for (var set : sets.values()) if (!sourceSets.containsKey(id(set,"source_adset_id")) || !origins.add(id(set,"source_adset_id")))
            throw new IllegalStateException("Copied ad sets do not match the full source hierarchy");
        if (!origins.equals(sourceSets.keySet())) throw new IllegalStateException("Some source ad sets were not copied");
        origins.clear();
        for (var ad : ads.values()) {
            String origin = id(ad,"source_ad_id");
            if (!sourceAds.containsKey(origin) || !origins.add(origin)
                    || !id(sourceAds.get(origin),"adset_id").equals(id(sets.get(id(ad,"adset_id")),"source_adset_id")))
                throw new IllegalStateException("Copied ads do not match the full source hierarchy");
        }
        if (!origins.equals(sourceAds.keySet())) throw new IllegalStateException("Some source ads were not copied");
    }

    private Map<String,Object> targeting(JsonNode original,String country) {
        if (original == null || !original.isObject()) throw new IllegalStateException("Copied ad set targeting is missing");
        for (var excluded : original.path("excluded_geo_locations").path("countries"))
            if (country.equals(excluded.asText())) throw new IllegalArgumentException("Target country is excluded by the source targeting");
        Map<String,Object> result = new LinkedHashMap<>();
        original.fields().forEachRemaining(e -> result.put(e.getKey(),mapper.convertValue(e.getValue(),Object.class)));
        Map<String,Object> geo = new LinkedHashMap<>();geo.put("countries",List.of(country));
        if (original.path("geo_locations").has("location_types"))
            geo.put("location_types",mapper.convertValue(original.path("geo_locations").get("location_types"),Object.class));
        result.put("geo_locations",geo);
        return result;
    }
    private static boolean hasOnlyCountry(JsonNode geo,String country) {
        return geo.isObject() && geo.path("countries").isArray() && geo.path("countries").size()==1
                && country.equals(geo.path("countries").get(0).asText())
                && !geo.has("cities") && !geo.has("regions") && !geo.has("zips") && !geo.has("custom_locations");
    }
    private JsonNode parse(String raw) {
        try { var result=mapper.readTree(raw);if(result==null||!result.isObject())throw new IllegalArgumentException();return result; }
        catch (Exception exception) { throw new IllegalStateException("Meta returned an unreadable country copy response"); }
    }
    private static String id(JsonNode row,String field) {
        if (row==null || !row.path(field).isTextual()) throw new IllegalStateException("Meta response is missing "+field);
        return identifier(row.get(field).asText());
    }
    private static String identifier(String value) {
        if(value==null || !value.matches("[A-Za-z0-9_-]{1,255}")) throw new IllegalArgumentException("Invalid Meta object identifier");
        return value;
    }
    private static boolean sameAccount(MetaAccountEntity account,String id) {
        return account.getMetaAccountId().replaceFirst("^act_","").equals(id.replaceFirst("^act_",""));
    }
}
