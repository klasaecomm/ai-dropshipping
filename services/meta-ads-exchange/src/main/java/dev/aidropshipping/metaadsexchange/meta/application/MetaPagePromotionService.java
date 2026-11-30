package dev.aidropshipping.metaadsexchange.meta.application;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import dev.aidropshipping.metaadsexchange.config.meta.MetaBusinessSdkProperties;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAccountEntity;

import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.Instant;
import java.util.HashSet;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.function.LongSupplier;

/** A fresh account/token/Page read. It neither grants permissions nor sends a Meta write. */
@Service
public class MetaPagePromotionService {
    private static final int MAX_PAGES = 10;
    private static final Duration BUDGET = Duration.ofSeconds(20);
    private final MetaGraphApiClient graph;
    private final MetaTokenEncryptionService encryption;
    private final MetaApiRateLimiter limiter;
    private final MetaBusinessSdkProperties properties;
    private final ObjectMapper mapper;
    private final LongSupplier nanoTime;

    @Autowired
    public MetaPagePromotionService(MetaGraphApiClient graph, MetaTokenEncryptionService encryption,
            MetaApiRateLimiter limiter, MetaBusinessSdkProperties properties, ObjectMapper mapper) {
        this(graph,encryption,limiter,properties,mapper,System::nanoTime);
    }
    MetaPagePromotionService(MetaGraphApiClient graph, MetaTokenEncryptionService encryption,
            MetaApiRateLimiter limiter, MetaBusinessSdkProperties properties, ObjectMapper mapper, LongSupplier nanoTime) {
        this.graph=graph; this.encryption=encryption; this.limiter=limiter;
        this.properties=properties; this.mapper=mapper; this.nanoTime=nanoTime;
    }

    public enum Status { ELIGIBLE, ABSENT, UNVERIFIED }
    /** {@code retryAt}: set only for {@link #RATE_LIMITED} — when the account's Meta cooldown ends and the check can run again. */
    public record Result(Status status, String metaAccountId, String pageId, String code, String message, Instant checkedAt, Instant retryAt) {
        public Result(Status status, String metaAccountId, String pageId, String code, String message, Instant checkedAt) {
            this(status,metaAccountId,pageId,code,message,checkedAt,null);
        }
    }
    /** Meta (or the local limiter) throttles this ad account: the Page was not checked, its access is unknown, not missing. */
    public static final String RATE_LIMITED = "META_RATE_LIMITED";
    public static final class Blocked extends IllegalStateException {
        public Blocked(Result result) { super(result.code()+": "+result.message()); }
    }

    public void requireEligible(MetaAccountEntity account) {
        requireEligible(account,null);
    }

    /** {@code pageId} = Strona ze zlecenia (np. Strona marki produktu); null = Strona konta reklamowego. */
    public void requireEligible(MetaAccountEntity account, String pageId) {
        var result=check(account,pageId);
        if(result.status()!=Status.ELIGIBLE) throw new Blocked(result);
    }

    public Result check(MetaAccountEntity account) {
        return check(account,null);
    }

    /** Ta sama świeża weryfikacja dla wskazanej Strony (bez niej: Strona konta). Niepoprawny identyfikator = odmowa wprost. */
    public Result check(MetaAccountEntity account, String requestedPageId) {
        String requested=MetaCreativeRequestValidator.pageId(requestedPageId,"pageId");
        String pageId=requested!=null ? requested : account.getPageId();
        try {
            if(pageId==null || !pageId.matches("[0-9]+")
                    || account.getMetaAccountId()==null || !account.getMetaAccountId().matches("act_[0-9]+"))
                return result(account,pageId,Status.UNVERIFIED);
            Instant blocked=limiter.blockedUntil(account);
            if(blocked!=null) return rateLimited(account,pageId,blocked);
            long deadline=nanoTime.getAsLong()+BUDGET.toNanos();
            String token=encryption.decrypt(account.getEncryptedAccessToken());
            String proof=appSecretProof(token);
            return limiter.withLaunchReadPacing(()-> {
                try {
                    var promoted=read(account,pageId,token,proof,deadline,false);
                    // A new Page can have ADVERTISE access while promote_pages is empty.
                    // Only fall back after a complete, successful read of the exact ad account.
                    return promoted.status()==Status.ABSENT ? read(account,pageId,token,proof,deadline,true) : promoted;
                }
                catch(MetaApiRateLimitException throttled) { return rateLimited(account,pageId,limiter,throttled); }
                catch(Exception failure) { return result(account,pageId,Status.UNVERIFIED); }
            },()->remaining(deadline));
        } catch(MetaApiRateLimitException throttled) {
            return rateLimited(account,pageId,limiter,throttled);
        } catch(Exception failure) {
            // SDK/HTTP exceptions can contain provider payloads and credentials. Return only a stable diagnosis.
            return result(account,pageId,Status.UNVERIFIED);
        }
    }

    private Result read(MetaAccountEntity account,String pageId,String token,String proof,long deadline,boolean assignedPages) throws Exception {
        var cursors=new HashSet<String>(); String after=null;
        for(int index=0; index<MAX_PAGES; index++) {
            var query=new LinkedHashMap<String,Object>(); query.put("fields",assignedPages ? "id,tasks" : "id"); query.put("limit",100);
            if(after!=null) query.put("after",after);
            if(proof!=null) query.put("appsecret_proof",proof);
            remaining(deadline);
            String payload=limiter.callUnchecked(account,"launch.page-promotion.read",()->
                    graph.get(assignedPages ? "/me/accounts" : "/"+account.getMetaAccountId()+"/promote_pages",token,query,remaining(deadline)));
            // A response which exceeded the budget is not a successful verification.
            remaining(deadline);
            JsonNode root=mapper.readTree(payload);
            if(root==null || root.has("error") || !root.path("data").isArray()) return result(account,pageId,Status.UNVERIFIED);
            for(JsonNode page:root.path("data")) {
                if(!page.path("id").isTextual() || !page.path("id").asText().matches("[0-9]+")) return result(account,pageId,Status.UNVERIFIED);
                if(pageId.equals(page.path("id").asText())) {
                    if(!assignedPages) return result(account,pageId,Status.ELIGIBLE);
                    JsonNode tasks=page.path("tasks");
                    if(!tasks.isArray()) return result(account,pageId,Status.UNVERIFIED);
                    boolean advertise=false;
                    for(JsonNode task:tasks) {
                        if(!task.isTextual()) return result(account,pageId,Status.UNVERIFIED);
                        if("ADVERTISE".equals(task.asText())) advertise=true;
                    }
                    return result(account,pageId,advertise ? Status.ELIGIBLE : Status.ABSENT);
                }
            }
            JsonNode paging=root.path("paging");
            if(!paging.isMissingNode() && !paging.isNull() && !paging.isObject()) return result(account,pageId,Status.UNVERIFIED);
            JsonNode next=paging.path("next");
            if(!next.isMissingNode() && !next.isNull() && !next.isTextual()) return result(account,pageId,Status.UNVERIFIED);
            boolean hasNext=next.isTextual() && !next.asText().isBlank();
            JsonNode cursorSet=paging.path("cursors");
            if(!cursorSet.isMissingNode() && !cursorSet.isNull() && !cursorSet.isObject()) return result(account,pageId,Status.UNVERIFIED);
            JsonNode cursor=cursorSet.path("after");
            if(!cursor.isMissingNode() && !cursor.isNull() && !cursor.isTextual()) return result(account,pageId,Status.UNVERIFIED);
            // Never follow a provider-supplied next URL. Rebuild the same account endpoint using an opaque cursor.
            if(!hasNext && (root.path("data").isEmpty() || cursor.isMissingNode() || cursor.isNull())) return result(account,pageId,Status.ABSENT);
            if(!cursor.isTextual() || cursor.asText().isBlank() || cursor.asText().length()>2048
                    || !cursors.add(cursor.asText())) return result(account,pageId,Status.UNVERIFIED);
            after=cursor.asText();
        }
        return result(account,pageId,Status.UNVERIFIED);
    }

    private Duration remaining(long deadline) {
        long nanos=deadline-nanoTime.getAsLong();
        if(nanos<=0) throw new IllegalStateException("Page promotion read budget exhausted");
        return Duration.ofNanos(nanos);
    }
    private String appSecretProof(String token) throws Exception {
        if(!properties.appSecretProofEnabled() || properties.appSecret()==null || properties.appSecret().isBlank()) return null;
        Mac mac=Mac.getInstance("HmacSHA256");
        mac.init(new SecretKeySpec(properties.appSecret().getBytes(StandardCharsets.UTF_8),"HmacSHA256"));
        return HexFormat.of().formatHex(mac.doFinal(token.getBytes(StandardCharsets.UTF_8)));
    }
    static Result rateLimited(MetaAccountEntity account,String pageId,MetaApiRateLimiter limiter,MetaApiRateLimitException throttled) {
        Instant until=limiter.blockedUntil(account);
        if(until==null) until=Instant.now().plus(throttled.retryAfter()!=null && !throttled.retryAfter().isNegative() ? throttled.retryAfter() : Duration.ofMinutes(1));
        return rateLimited(account,pageId,until);
    }
    static Result rateLimited(MetaAccountEntity account,String pageId,Instant until) {
        return new Result(Status.UNVERIFIED,account.getMetaAccountId(),pageId,RATE_LIMITED,
                "Meta chwilowo ogranicza zapytania z tego konta reklamowego (za dużo naraz). Strona nie była sprawdzana; sprawdzenie wróci po przerwie.",
                Instant.now(),until);
    }

    private static Result result(MetaAccountEntity account,String pageId,Status status) {
        return new Result(status,account.getMetaAccountId(),pageId, switch(status) {
            case ELIGIBLE -> "PAGE_PROMOTION_VERIFIED";
            case ABSENT -> "PAGE_NOT_PROMOTABLE";
            case UNVERIFIED -> "PAGE_PROMOTION_UNVERIFIED";
        }, switch(status) {
            case ELIGIBLE -> "Meta potwierdziła dostępność wybranej strony dla tego konta i tokena.";
            case ABSENT -> "Meta nie udostępnia wybranej strony do promowania na tym koncie z obecnym tokenem. Sprawdź wybór konta, strony i ich dostęp.";
            case UNVERIFIED -> "Nie udało się potwierdzić dostępności strony w Meta. Odśwież sprawdzenie przed uruchomieniem kampanii.";
        },Instant.now());
    }
}
