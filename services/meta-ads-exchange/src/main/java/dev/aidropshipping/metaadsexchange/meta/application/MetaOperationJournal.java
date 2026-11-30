package dev.aidropshipping.metaadsexchange.meta.application;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import lombok.RequiredArgsConstructor;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionTemplate;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Instant;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;
import java.util.function.Supplier;

/** Each external write has a durable claim and receipt, independent of the caller's transaction. */
@Service
@RequiredArgsConstructor
public class MetaOperationJournal {
    private final JdbcTemplate jdbc;
    private final PlatformTransactionManager transactionManager;
    private final ObjectMapper mapper;

    @org.springframework.transaction.annotation.Transactional(propagation = org.springframework.transaction.annotation.Propagation.NOT_SUPPORTED)
    public String perform(MetaAdsCommand command, String stepKey, String operation, String country,
                          String targetId, Map<String, ?> payload, Supplier<String> action) {
        return perform(new Context(command.ownerUserId(), command.metaAccountId(), command.idempotencyKey(), command.type().name()),
                stepKey, operation, country, targetId, payload, action);
    }

    @org.springframework.transaction.annotation.Transactional(propagation = org.springframework.transaction.annotation.Propagation.NOT_SUPPORTED)
    public String performLibraryAssetImport(String owner, UUID accountId, String key,
                                            Map<String, ?> payload, Supplier<String> action) {
        // The import hands Meta exactly one request (the upload), so a local refusal proves nothing was sent.
        return perform(new Context(owner, accountId, key, "LIBRARY_ASSET_IMPORT"),
                "upload", "LIBRARY_ASSET_UPLOAD", null, null, payload, action, true);
    }

    @org.springframework.transaction.annotation.Transactional(propagation = org.springframework.transaction.annotation.Propagation.NOT_SUPPORTED)
    public String performFullLaunch(String owner, UUID accountId, UUID requestId, String step,
                                    String operation, Map<String, ?> payload, Supplier<String> action) {
        return perform(new Context(owner, accountId, "full-launch:" + requestId, "FULL_LAUNCH"),
                step, operation, null, null, payload, action);
    }

    private String perform(Context command, String stepKey, String operation, String country,
                           String targetId, Map<String, ?> payload, Supplier<String> action) {
        return perform(command, stepKey, operation, country, targetId, payload, action, false);
    }

    /**
     * singleDispatch: the action hands Meta at most one request. Only then does a refusal by the local limiter prove that
     * nothing reached Meta, and the claim is released instead of becoming UNCERTAIN (otherwise a local refusal of the first
     * creative upload would close the product to every later launch, although Meta received nothing). Actions with several
     * requests keep the claim: an earlier request of the same action may already have changed something in Meta.
     */
    private String perform(Context command, String stepKey, String operation, String country,
                           String targetId, Map<String, ?> payload, Supplier<String> action, boolean singleDispatch) {
        require(command.ownerUserId(), 255);
        require(command.idempotencyKey(), 255);
        require(stepKey, 255);
        require(operation, 64);
        Objects.requireNonNull(command.metaAccountId(), "metaAccountId");
        String request = json(payload);
        String hash = hash(json(Map.of("type",command.type(),"operation",operation,
                "country",country == null ? "" : country,"targetId",targetId == null ? "" : targetId,"request",request)));
        var claim = transaction().execute(status -> {
            UUID id = UUID.randomUUID();
            int inserted = jdbc.update("""
                    INSERT INTO meta_operation_steps
                    (id,owner_user_id,meta_account_id,idempotency_key,step_key,operation,country,target_id,request_hash,request_payload,status,created_at,updated_at)
                    VALUES (?,?,?,?,?,?,?,?,?,?,'STARTED',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)
                    ON CONFLICT (owner_user_id,meta_account_id,idempotency_key,step_key) DO NOTHING
                    """, id,command.ownerUserId(),command.metaAccountId(),command.idempotencyKey(),stepKey,operation,country,targetId,hash,request);
            var row = jdbc.queryForMap("""
                    SELECT id,request_hash,status,target_id FROM meta_operation_steps
                    WHERE owner_user_id=? AND meta_account_id=? AND idempotency_key=? AND step_key=? FOR UPDATE
                    """,command.ownerUserId(),command.metaAccountId(),command.idempotencyKey(),stepKey);
            if (!hash.equals(row.get("request_hash")))
                throw new IllegalStateException("Operation step already exists with a different request");
            if (inserted == 0 && !"COMPLETED".equals(row.get("status")))
                throw new IllegalStateException("Operation step has no confirmed outcome; inspect it before any retry");
            return new Claim((UUID) row.get("id"),inserted == 1,(String) row.get("target_id"));
        });
        if (!claim.execute()) { require(claim.targetId(),255); return claim.targetId(); }
        String result;
        try {
            result = action.get();
            require(result, 255);
        } catch (RuntimeException exception) {
            if (singleDispatch && exception instanceof MetaApiRateLimitException limit && limit.refusedBeforeDispatch()) {
                transaction().executeWithoutResult(status -> jdbc.update(
                        "DELETE FROM meta_operation_steps WHERE id=? AND status='STARTED'", claim.id()));
                throw exception;
            }
            transaction().executeWithoutResult(status -> jdbc.update("""
                    UPDATE meta_operation_steps SET status='UNCERTAIN',last_error=?,updated_at=CURRENT_TIMESTAMP
                    WHERE id=? AND status='STARTED'
                    """, MetaApiErrorClassifier.writeFailureDescription(exception),claim.id()));
            throw exception;
        }
        transaction().executeWithoutResult(status -> {
            if (jdbc.update("""
                    UPDATE meta_operation_steps SET status='COMPLETED',target_id=?,last_error=NULL,updated_at=CURRENT_TIMESTAMP
                    WHERE id=? AND status='STARTED'
                    """,result,claim.id()) != 1)
                throw new IllegalStateException("Operation receipt could not be recorded");
        });
        return result;
    }

    /** Read a committed library proof without opening or retrying an external operation. */
    public java.util.Optional<LibraryReceipt> completedLibraryImport(String owner, UUID accountId, String key) {
        require(owner,255); require(key,255); Objects.requireNonNull(accountId);
        var rows=jdbc.queryForList("""
                SELECT operation,country,request_hash,request_payload,status,target_id FROM meta_operation_steps
                WHERE owner_user_id=? AND meta_account_id=? AND idempotency_key=? AND step_key='upload'
                """,owner,accountId,key);
        if(rows.isEmpty()) return java.util.Optional.empty();
        var row=rows.getFirst();
        String request=(String)row.get("request_payload");
        String expected=hash(json(Map.of("type","LIBRARY_ASSET_IMPORT","operation","LIBRARY_ASSET_UPLOAD",
                "country","","targetId","","request",request)));
        if(!"LIBRARY_ASSET_UPLOAD".equals(row.get("operation")) || row.get("country")!=null || !expected.equals(row.get("request_hash")))
            throw new IllegalStateException("Dowód importu kreacji jest niespójny. Sprawdź operację przed wznowieniem.");
        if(!"COMPLETED".equals(row.get("status")))
            throw new IllegalStateException("Import kreacji nie ma potwierdzonego wyniku. Sprawdź operację przed wznowieniem.");
        String target=(String)row.get("target_id"); require(target,255);
        try {
            var payload=mapper.readTree(request);
            if(payload==null || !payload.isObject()) throw new IllegalArgumentException();
            return java.util.Optional.of(new LibraryReceipt(target,payload));
        } catch(Exception invalid) { throw new IllegalStateException("Nie można odczytać dowodu importu kreacji."); }
    }
    public record LibraryReceipt(String assetId, com.fasterxml.jackson.databind.JsonNode payload) {}

    public boolean hasUnconfirmedLibraryImports(dev.aidropshipping.metaadsexchange.meta.persistence.MetaFullLaunchRequestEntity launch) {
        try {
            var request=mapper.readValue(launch.getPayloadJson(),dev.aidropshipping.metaadsexchange.web.dto.MetaFullLaunchRequest.class);
            if(request.libraryAssets()==null || request.libraryAssets().isEmpty()) return false;
            if(launch.getExecutionMetaAccountId()==null) return true;
            for(var entry:request.libraryAssets().entrySet()) {
                if(entry.getValue()==null || entry.getValue().checksum()==null) return true;
                String key="library:"+entry.getKey()+":"+entry.getValue().checksum()+":"+launch.getExecutionMetaAccountId();
                // This validates the journal proof too; absence permits a first import, uncertainty never does.
                completedLibraryImport(launch.getOwnerUserId(),launch.getMetaAccountId(),key);
            }
            return false;
        } catch(Exception invalidOrUnknown) { return true; }
    }

    public List<Step> list(UUID accountId, String owner, String idempotencyKey) {
        return jdbc.query("""
                SELECT id,step_key,operation,country,status,target_id,last_error,created_at,updated_at
                FROM meta_operation_steps WHERE owner_user_id=? AND meta_account_id=? AND idempotency_key=?
                ORDER BY created_at,id
                """,(rs,row) -> new Step(rs.getObject("id",UUID.class),rs.getString("step_key"),rs.getString("operation"),
                rs.getString("country"),rs.getString("status"),rs.getString("target_id"),rs.getString("last_error"),
                rs.getTimestamp("created_at").toInstant(),rs.getTimestamp("updated_at").toInstant()),owner,accountId,idempotencyKey);
    }

    private TransactionTemplate transaction() {
        var tx = new TransactionTemplate(transactionManager);
        tx.setPropagationBehavior(TransactionDefinition.PROPAGATION_REQUIRES_NEW);
        return tx;
    }
    private String json(Object value) {
        try { return mapper.writer().with(com.fasterxml.jackson.databind.SerializationFeature.ORDER_MAP_ENTRIES_BY_KEYS).writeValueAsString(value); }
        catch (JsonProcessingException exception) { throw new IllegalArgumentException("Cannot record operation request"); }
    }
    private static String hash(String value) {
        try { return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8))); }
        catch (NoSuchAlgorithmException impossible) { throw new IllegalStateException(impossible); }
    }
    private static void require(String value,int max) {
        if (value == null || value.isBlank() || value.length()>max) throw new IllegalArgumentException("Invalid operation journal identifier");
    }
    private record Context(String ownerUserId, UUID metaAccountId, String idempotencyKey, String type) {}
    private record Claim(UUID id,boolean execute,String targetId) {}
    public record Step(UUID id,String stepKey,String operation,String country,String status,String targetId,String lastError,
                       Instant createdAt,Instant updatedAt) {}
}
