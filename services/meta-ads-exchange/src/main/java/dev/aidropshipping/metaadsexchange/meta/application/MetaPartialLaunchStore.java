package dev.aidropshipping.metaadsexchange.meta.application;

import com.fasterxml.jackson.databind.ObjectMapper;
import lombok.RequiredArgsConstructor;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;
import java.util.*;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;

@Component
@RequiredArgsConstructor
public class MetaPartialLaunchStore {
    private final JdbcTemplate jdbc;
    private final ObjectMapper json;

    public void review(MetaPartialLaunchResolutionService.Review row) {
        jdbc.update("insert into meta_partial_launch_reviews(id,request_id,owner_user_id,meta_account_id,review_json,created_at) values(?,?,?,?,?,?)",
                row.id(),row.requestId(),row.owner(),row.accountId(),write(row),OffsetDateTime.ofInstant(row.createdAt(),ZoneOffset.UTC));
    }
    public MetaPartialLaunchResolutionService.Review review(UUID account,String owner,UUID request,UUID id) {
        var rows=jdbc.queryForList("select review_json from meta_partial_launch_reviews where id=? and request_id=? and owner_user_id=? and meta_account_id=?",
                String.class,id,request,owner,account);
        if(rows.size()!=1)throw new MetaResourceNotFoundException("Nie znaleziono przeglądu częściowej próby.");
        return read(rows.getFirst(),MetaPartialLaunchResolutionService.Review.class);
    }
    public void decide(MetaPartialLaunchResolutionService.Review review,MetaPartialLaunchResolutionService.Decision decision) {
        jdbc.update("insert into meta_partial_launch_decisions(review_id,request_id,owner_user_id,meta_account_id,decision_json,decided_at) values(?,?,?,?,?,?)",
                review.id(),review.requestId(),review.owner(),review.accountId(),write(decision),OffsetDateTime.ofInstant(decision.decidedAt(),ZoneOffset.UTC));
    }
    public Optional<MetaPartialLaunchResolutionService.Decision> decision(UUID account,String owner,UUID request,UUID id) {
        return jdbc.queryForList("select decision_json from meta_partial_launch_decisions where review_id=? and request_id=? and owner_user_id=? and meta_account_id=?",
                String.class,id,request,owner,account).stream().findFirst().map(value->read(value,MetaPartialLaunchResolutionService.Decision.class));
    }
    public List<MetaPartialLaunchResolutionService.Decision> decisions(UUID account,String owner,UUID request) {
        return jdbc.queryForList("select decision_json from meta_partial_launch_decisions where request_id=? and owner_user_id=? and meta_account_id=? order by decided_at,review_id",
                String.class,request,owner,account).stream().map(value->read(value,MetaPartialLaunchResolutionService.Decision.class)).toList();
    }
    public StepProof step(UUID account,String owner,UUID request,UUID step) {
        var rows=jdbc.query("select id,step_key,operation,status,target_id,request_hash,request_payload,last_error from meta_operation_steps where id=? and owner_user_id=? and meta_account_id=? and idempotency_key=?",
                (r,n)->new StepProof(r.getObject("id",UUID.class),r.getString("step_key"),r.getString("operation"),r.getString("status"),r.getString("target_id"),r.getString("request_hash"),r.getString("request_payload"),r.getString("last_error")),
                step,owner,account,"full-launch:"+request);
        if(rows.size()!=1)throw new MetaResourceNotFoundException("Nie znaleziono kroku tej próby.");
        return rows.getFirst();
    }
    public void bind(UUID account,String owner,UUID request,StepProof original,String target) {
        // Serialize claims of the same physical object across different stopped launches.
        jdbc.queryForObject("select pg_advisory_xact_lock(hashtextextended(?,0))",Object.class,account+":"+original.operation()+":"+target);
        if(original.operation().endsWith("_CREATE") && claimedByAnotherLaunch(account,owner,request,original.operation(),target))
            throw new IllegalStateException("Ten obiekt jest już zapisany w innej próbie tworzenia.");
        if(original.operation().endsWith("_CREATE") && Boolean.TRUE.equals(jdbc.queryForObject(
                "select exists(select 1 from meta_operation_steps where owner_user_id=? and meta_account_id=? and operation=? and target_id=? and id<>? and status='COMPLETED')",
                Boolean.class,owner,account,original.operation(),target,original.id())))
            throw new IllegalStateException("Ten obiekt jest już przypisany do innego kroku tworzenia.");
        if(jdbc.update("update meta_operation_steps set status='COMPLETED',target_id=?,last_error=null,updated_at=CURRENT_TIMESTAMP where id=? and owner_user_id=? and meta_account_id=? and idempotency_key=? and status=? and request_hash=?",
                target,original.id(),owner,account,"full-launch:"+request,original.status(),original.requestHash())!=1)
            throw new IllegalStateException("Krok zmienił się przed zapisaniem decyzji.");
    }
    private boolean claimedByAnotherLaunch(UUID account,String owner,UUID request,String operation,String target) {
        String column=switch(operation) {
            case "FULL_LAUNCH_CAMPAIGN_CREATE" -> "meta_campaign_id";
            case "FULL_LAUNCH_ADSET_CREATE" -> "meta_ad_set_ids_json";
            case "FULL_LAUNCH_CREATIVE_CREATE" -> "meta_creative_ids_json";
            case "FULL_LAUNCH_AD_CREATE" -> "meta_ad_ids_json";
            default -> throw new IllegalStateException("Unknown creation operation");
        };
        if(column.equals("meta_campaign_id")) return Boolean.TRUE.equals(jdbc.queryForObject(
                "select exists(select 1 from meta_full_launch_requests where meta_account_id=? and owner_user_id=? and id<>? and meta_campaign_id=?)",
                Boolean.class,account,owner,request,target));
        String value="coalesce("+column+",'{}')::jsonb";
        return Boolean.TRUE.equals(jdbc.queryForObject("select exists(select 1 from meta_full_launch_requests r where meta_account_id=? and owner_user_id=? and id<>? and ("
                +value+" @> jsonb_build_array(cast(? as text)) or exists(select 1 from jsonb_each_text(case when jsonb_typeof("+value+")='object' then "+value+" else '{}'::jsonb end) item where item.value=?)))",
                Boolean.class,account,owner,request,target,target));
    }
    private String write(Object value) {try{return json.writeValueAsString(value);}catch(Exception e){throw new IllegalStateException("Cannot save partial launch audit");}}
    private <T>T read(String value,Class<T> type) {try{return json.readValue(value,type);}catch(Exception e){throw new IllegalStateException("Cannot read partial launch audit");}}
    public record StepProof(UUID id,String stepKey,String operation,String status,String targetId,String requestHash,String requestPayload,String lastError) {}
}
