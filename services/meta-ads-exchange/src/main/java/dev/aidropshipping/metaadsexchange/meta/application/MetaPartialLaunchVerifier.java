package dev.aidropshipping.metaadsexchange.meta.application;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import dev.aidropshipping.metaadsexchange.automation.domain.CampaignPreset;
import dev.aidropshipping.metaadsexchange.meta.persistence.*;
import dev.aidropshipping.metaadsexchange.web.dto.*;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.*;

/** Proves the selected object's account and recorded content. The operator must confirm its identity. */
@Service
@RequiredArgsConstructor
public class MetaPartialLaunchVerifier {
    private final MetaGraphApiClient graph;
    private final MetaTokenEncryptionService encryption;
    private final MetaAssetRepository assets;
    private final MetaAccountCampaignManagementService provider;
    private final MetaApiRateLimiter limiter;
    private final MetaOperationJournal journal;
    private final MetaPartialLaunchStore store;
    private final ObjectMapper json;

    public Report binding(MetaAccountEntity account,MetaFullLaunchRequestEntity launch,MetaPartialLaunchStore.StepProof step,String target) {
        identifier(target);
        if (!Set.of("STARTED","UNCERTAIN").contains(step.status())) throw new IllegalStateException("Ten krok ma już potwierdzony wynik.");
        var proof=proof(account,launch,step);
        var expected=json.createObjectNode();expected.put("id",target);expected.put("account_id",account.getMetaAccountId().replaceFirst("^act_",""));
        String fields;
        var input=proof.path("input");
        var payload=read(launch.getPayloadJson());
        switch (step.operation()) {
            case "FULL_LAUNCH_CAMPAIGN_CREATE" -> {
                if(!"campaign".equals(step.stepKey())) throw invalid();
                expected.put("name",input.path("name").asText());expected.put("objective",launch.getPreset().metaObjective().toString());expected.put("status","PAUSED");
                fields="id,account_id,name,objective,status";
            }
            case "FULL_LAUNCH_ADSET_CREATE" -> {
                index(step,"adset",payload.path("adSets"));
                var request=convert(input.path("request"),MetaFullLaunchAdSetRequest.class);
                expected.put("name",request.name().trim());expected.put("campaign_id",input.path("campaignId").asText());
                expected.put("daily_budget",request.dailyBudget());expected.put("billing_event",MetaLaunchAdSetDefaults.billingEvent(request.billingEvent()));
                expected.put("optimization_goal",MetaLaunchAdSetDefaults.optimizationGoal(request.optimizationGoal(),launch.getPreset()));
                expected.set("targeting",read(MetaLaunchAdSetDefaults.targeting(request.targetingJson(),request.placement(),json)));
                var configuration = account;
                if(request.promotedObjectJson()==null && launch.getPreset()==CampaignPreset.SALES && !payload.hasNonNull("productSetId")) configuration=pinnedAccount(account,launch);
                String promoted=MetaLaunchAdSetDefaults.promotedObject(request.promotedObjectJson(),configuration,launch.getPreset(),payload.path("productSetId").asText(null));
                if(promoted!=null)expected.set("promoted_object",read(promoted));expected.put("status","PAUSED");
                fields="id,account_id,name,campaign_id,daily_budget,billing_event,optimization_goal,targeting,promoted_object,status";
            }
            case "FULL_LAUNCH_CREATIVE_CREATE" -> {
                index(step,"creative",payload.path("creatives"));
                var request=convert(input,MetaFullLaunchCreativeRequest.class);
                var selected=new ArrayList<MetaAssetEntity>();
                for(UUID id:MetaCreativeSpecFactory.requestedAssetIds(request)) selected.add(assets.findByIdAndOwnerUserIdAndMetaAccountId(id,account.getOwnerUserId(),account.getId()).orElseThrow(MetaPartialLaunchVerifier::invalid));
                // Strona ze zlecenia (Strona marki) jest częścią utrwalonej treści próby; bez niej — utrwalona Strona konta.
                var prepared=MetaCreativeSpecFactory.prepare(pinnedAccount(account,launch),request,selected,payload.path("productCatalogId").asText(null),payload.path("productSetId").asText(null),payload.path("pageId").asText(null));
                expected.put("name",request.name().trim());expected.set("object_story_spec",read(prepared.objectStorySpecJson()));
                if(prepared.productSetId()!=null)expected.put("product_set_id",prepared.productSetId());
                fields="id,account_id,name,object_story_spec,product_set_id";
            }
            case "FULL_LAUNCH_AD_CREATE" -> {
                index(step,"ad",payload.path("ads"));
                expected.put("name",input.path("request").path("name").asText().trim());expected.put("adset_id",input.path("adSetId").asText());
                expected.set("creative",json.createObjectNode().put("id",input.path("creativeId").asText()));expected.put("status","PAUSED");
                fields="id,account_id,name,adset_id,creative,status";
            }
            default -> {
                if(!step.operation().matches("FULL_LAUNCH_(?:CAMPAIGN|ADSET|AD)_(?:ACTIVE|PAUSED)")
                        && !step.operation().equals("FULL_LAUNCH_STATUS_CONFLICT")) throw invalid();
                if(!target.equals(proof.path("targetId").asText()) || !Set.of("ACTIVE","PAUSED").contains(proof.path("status").asText())) throw invalid();
                expected.put("status",proof.path("status").asText());fields="id,account_id,status";
            }
        }
        var observed=read(graph.getWithLocalWait(account,"launch.resolution.object.get","/"+target,
                encryption.decrypt(account.getEncryptedAccessToken()),Map.of("fields",fields)));
        if(!contains(expected,observed)) throw new IllegalStateException("Wskazany obiekt ma inne konto, powiązania, treść lub status niż zapisany krok. Nie można go przypisać.");
        return new Report("BIND_EXISTING_OBJECT",step.id(),target,expected,project(expected,observed),
                "Wskazany obiekt odpowiada zapisanej konfiguracji. Potwierdź, że jest wynikiem tej konkretnej próby; sama zgodność nazwy nie wystarcza.");
    }

    public Report closing(MetaAccountEntity account,MetaFullLaunchRequestEntity launch) {
        var steps=journal.list(account.getId(),account.getOwnerUserId(),"full-launch:"+launch.getId());
        var expectedSets=ids(launch.getMetaAdSetIdsJson());var expectedAds=ids(launch.getMetaAdIdsJson());
        String campaign=launch.getMetaCampaignId();
        var abandonedAdSteps=new ArrayList<String>();
        if(journal.hasUnconfirmedLibraryImports(launch)) throw new IllegalStateException("Najpierw rozstrzygnij niepotwierdzony import biblioteki.");
        for(var step:steps) if(!"COMPLETED".equals(step.status())) {
            // A stopped ad creation may be abandoned without inventing a successful receipt.
            // Its known parents must still be paused and their complete provider hierarchy must
            // contain exactly the recorded objects (checked below, again when accepting review).
            if("FULL_LAUNCH_AD_CREATE".equals(step.operation())
                    && Set.of("STARTED","UNCERTAIN").contains(step.status()) && campaign!=null
                    && launch.getStatus()==MetaRequestStatus.FAILED && launch.getNextRetryAt()==null
                    && step.updatedAt().plusSeconds(900).isBefore(java.time.Instant.now())) {
                var saved=store.step(account.getId(),account.getOwnerUserId(),launch.getId(),step.id());
                var input=proof(account,launch,saved).path("input");
                var payload=read(launch.getPayloadJson());
                int position=index(saved,"ad",payload.path("ads"));
                var request=payload.path("ads").get(position);
                if(!request.equals(input.path("request"))
                        || !expectedSets.contains(input.path("adSetId").asText())
                        || !read(launch.getMetaAdSetIdsJson()).path(request.path("adSetName").asText()).asText().equals(input.path("adSetId").asText())
                        || !ids(launch.getMetaCreativeIdsJson()).contains(input.path("creativeId").asText())
                        || !read(launch.getMetaCreativeIdsJson()).path(request.path("creativeName").asText()).asText().equals(input.path("creativeId").asText()))
                    throw new IllegalStateException("Niepotwierdzona reklama nie odpowiada zapisanym rodzicom i kreacji tej próby.");
                abandonedAdSteps.add(step.id().toString());
                continue;
            }
            if (!step.operation().matches("FULL_LAUNCH_(?:CAMPAIGN|ADSET|AD)_(?:ACTIVE|PAUSED)")
                && !step.operation().equals("FULL_LAUNCH_STATUS_CONFLICT"))
            throw new IllegalStateException("Nieznany wynik tworzenia wymaga przypisania potwierdzonego obiektu przed zamknięciem próby.");
            var proof=proof(account,launch,store.step(account.getId(),account.getOwnerUserId(),launch.getId(),step.id()));
            String target=proof.path("targetId").asText();
            if(!target.equals(campaign) && !expectedSets.contains(target) && !expectedAds.contains(target))
                throw new IllegalStateException("Niepotwierdzona zmiana dotyczy obiektu spoza rozliczonej hierarchii.");
        }
        if(campaign==null) {
            if(!steps.isEmpty() || !expectedSets.isEmpty() || !expectedAds.isEmpty() || !ids(launch.getMetaCreativeIdsJson()).isEmpty()) throw new IllegalStateException("Brakuje rozliczenia zapisanych operacji.");
            return new Report("CLOSE_PARTIAL",null,null,json.createObjectNode(),json.createObjectNode(),"Brak zapisanych operacji tworzenia. Próba zostanie zamknięta bez wysyłania do Meta.");
        }
        try {
            var snapshot=limiter.withLaunchReadPacing(()->new MetaCampaignDetailsRefreshResult(
                    provider.getCampaign(account.getId(),account.getOwnerUserId(),campaign),
                    provider.listCampaignAdSets(account.getId(),account.getOwnerUserId(),campaign),
                    provider.listCampaignAds(account.getId(),account.getOwnerUserId(),campaign)));
            var observed=json.createObjectNode();observed.put("campaignId",campaign);observed.put("status",snapshot.campaign().status());
            observed.set("adSets",json.valueToTree(snapshot.adSets().stream().sorted(Comparator.comparing(MetaAdSetSummary::id))
                    .map(s->Map.of("id",s.id(),"campaignId",s.campaignId(),"status",s.status())).toList()));
            observed.set("ads",json.valueToTree(snapshot.ads().stream().sorted(Comparator.comparing(MetaAdSummary::id))
                    .map(a->Map.of("id",a.id(),"campaignId",a.campaignId(),"adSetId",a.adSetId(),"status",a.status(),"creativeId",a.creativeId()==null?"":a.creativeId())).toList()));
            if(!abandonedAdSteps.isEmpty()) observed.set("abandonedUnconfirmedAdSteps",json.valueToTree(abandonedAdSteps.stream().sorted().toList()));
            if(!campaign.equals(snapshot.campaign().id()) || !"PAUSED".equals(snapshot.campaign().status())
                    || snapshot.adSets().size()!=expectedSets.size() || snapshot.ads().size()!=expectedAds.size()
                    || !expectedSets.equals(new HashSet<>(snapshot.adSets().stream().map(MetaAdSetSummary::id).toList()))
                    || !expectedAds.equals(new HashSet<>(snapshot.ads().stream().map(MetaAdSummary::id).toList()))
                    || snapshot.adSets().stream().anyMatch(s->!campaign.equals(s.campaignId())||!"PAUSED".equals(s.status()))
                    || snapshot.ads().stream().anyMatch(a->!campaign.equals(a.campaignId())||!expectedSets.contains(a.adSetId())||!"PAUSED".equals(a.status())))
                throw new IllegalStateException("Hierarchia ma nierozliczone obiekty lub nie jest w całości wstrzymana. Nie można zamknąć próby.");
            return new Report("CLOSE_PARTIAL",null,campaign,json.createObjectNode().put("status","PAUSED"),observed,
                    "Potwierdzono wstrzymaną hierarchię. Próba pozostanie nieukończona i zostanie zamknięta; obiekty pozostaną w Meta. Żadna reklama nie zostanie zmieniona."
                    +(abandonedAdSteps.isEmpty()?"":" Zaniechane kroki tworzenia reklam pozostaną bez potwierdzenia sukcesu; ich ponowienie będzie zabronione."));
        } catch(com.facebook.ads.sdk.APIException failure) {throw new IllegalStateException("Nie udało się odczytać istniejącej hierarchii Meta.");}
    }

    private JsonNode proof(MetaAccountEntity account,MetaFullLaunchRequestEntity launch,MetaPartialLaunchStore.StepProof step) {
        var proof=read(step.requestPayload());
        String expectedHash=hash(write(Map.of("type","FULL_LAUNCH","operation",step.operation(),"country","","targetId","","request",step.requestPayload())));
        if (!expectedHash.equals(step.requestHash()) || !launch.getPayloadJson().equals(proof.path("launchPayload").asText())
                || !account.getMetaAccountId().equals(proof.path("metaAccountId").asText()))
            throw new IllegalStateException("Zapis kroku nie odpowiada treści próby lub pierwotnemu kontu.");
        return proof;
    }

    private MetaAccountEntity pinnedAccount(MetaAccountEntity current,MetaFullLaunchRequestEntity launch) {
        if(launch.getExecutionConfigurationJson()==null)throw new IllegalStateException("Starsza próba nie zachowała konfiguracji strony. Nie można jej odtworzyć z bieżących ustawień.");
        var node=read(launch.getExecutionConfigurationJson());
        return MetaAccountEntity.create(MetaAccountEntity.MetaAccountCreation.builder().ownerUserId(current.getOwnerUserId()).name("Pinned launch")
                .metaAccountId(current.getMetaAccountId()).pageId(node.path("pageId").asText()).pixelId(node.path("pixelId").asText())
                .currency(node.path("currency").asText()).timezone(node.path("timezone").asText()).businessId(node.path("businessId").asText()).build());
    }
    private static int index(MetaPartialLaunchStore.StepProof step,String prefix,JsonNode values) {
        try {String[] parts=step.stepKey().split(":");int index=Integer.parseInt(parts[1]);if(parts.length!=2||!prefix.equals(parts[0])||!values.isArray()||index<0||index>=values.size())throw invalid();return index;}
        catch(RuntimeException failure){throw invalid();}
    }
    private Set<String> ids(String value) {var result=new HashSet<String>();if(value==null)return result;var node=read(value);node.elements().forEachRemaining(item->result.add(item.asText()));return result;}
    static boolean contains(JsonNode expected,JsonNode observed) {
        if(expected.isObject())return observed.isObject()&&expected.properties().stream().allMatch(e->observed.has(e.getKey())&&contains(e.getValue(),observed.get(e.getKey())));
        if(expected.isArray())return observed.isArray()&&expected.size()==observed.size()&&java.util.stream.IntStream.range(0,expected.size()).allMatch(i->contains(expected.get(i),observed.get(i)));
        return expected.isNull()?observed.isNull():expected.asText().equals(observed.asText());
    }
    private JsonNode project(JsonNode expected,JsonNode actual) {
        if(expected.isObject()){ObjectNode result=json.createObjectNode();expected.properties().forEach(e->result.set(e.getKey(),project(e.getValue(),actual.get(e.getKey()))));return result;}return actual;
    }
    private static void identifier(String id){if(id==null||!id.matches("[0-9]{1,30}"))throw new IllegalArgumentException("Podaj numeryczny identyfikator obiektu z Meta.");}
    private static IllegalStateException invalid(){return new IllegalStateException("Nie można jednoznacznie odtworzyć zapisanego kroku.");}
    private JsonNode read(String value){try{return json.readTree(value);}catch(Exception e){throw invalid();}}
    private <T>T convert(JsonNode value,Class<T> type){try{return json.treeToValue(value,type);}catch(Exception e){throw invalid();}}
    private String write(Object value){try{return json.writer().with(com.fasterxml.jackson.databind.SerializationFeature.ORDER_MAP_ENTRIES_BY_KEYS).writeValueAsString(value);}catch(Exception e){throw invalid();}}
    private static String hash(String value){try{return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8)));}catch(Exception e){throw invalid();}}
    public record Report(String kind,UUID stepId,String targetId,Map<String,Object> expected,Map<String,Object> observed,String message) {
        // HTTP uses Jackson 3; persistence uses Jackson 2. Do not expose a Jackson 2 tree
        // as an HTTP DTO: Jackson 3 would serialize its bean flags instead of the proof.
        public Report(String kind,UUID stepId,String targetId,JsonNode expected,JsonNode observed,String message) {
            this(kind,stepId,targetId,plain(expected),plain(observed),message);
        }
        private static Map<String,Object> plain(JsonNode node) {
            return new ObjectMapper().convertValue(node,new com.fasterxml.jackson.core.type.TypeReference<Map<String,Object>>() {});
        }
    }
}
