package dev.aidropshipping.metaadsexchange.meta.application;

import com.fasterxml.jackson.databind.ObjectMapper;
import lombok.RequiredArgsConstructor;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.*;

@Repository
@RequiredArgsConstructor
public class MetaLaunchResolutionStore {
    private final JdbcTemplate jdbc;
    private final ObjectMapper json;

    public void saveReview(Review row) {
        jdbc.update("""
                insert into meta_launch_resolution_reviews
                (id,request_id,owner_user_id,meta_account_id,launch_fingerprint,report_fingerprint,original_state_json,report_json,created_at,expires_at)
                values (?,?,?,?,?,?,?,?,?,?)
                """,row.id(),row.requestId(),row.owner(),row.accountId(),row.launchFingerprint(),row.reportFingerprint(),row.originalState(),row.reportJson(),utc(row.createdAt()),utc(row.expiresAt()));
    }
    public Optional<Review> review(UUID accountId,String owner,UUID requestId,UUID reviewId) {
        return jdbc.query("select * from meta_launch_resolution_reviews where id=? and request_id=? and owner_user_id=? and meta_account_id=?",
                (rs,n)->new Review(rs.getObject("id",UUID.class),rs.getObject("request_id",UUID.class),rs.getString("owner_user_id"),rs.getObject("meta_account_id",UUID.class),rs.getString("launch_fingerprint"),rs.getString("report_fingerprint"),rs.getString("original_state_json"),rs.getString("report_json"),instant(rs,"created_at"),instant(rs,"expires_at")),
                reviewId,requestId,owner,accountId).stream().findFirst();
    }
    public void decide(Review review,String actor,String reason,String fingerprint,String report,Instant now) {
        jdbc.update("""
                insert into meta_launch_resolutions
                (request_id,review_id,owner_user_id,meta_account_id,actor_user_id,kind,reason,decision_fingerprint,confirmed_report_json,decided_at)
                values (?,?,?,?,?,'ACCEPT_EXISTING_RESULT',?,?,?,?)
                """,review.requestId(),review.id(),review.owner(),review.accountId(),actor,reason,fingerprint,report,utc(now));
    }
    public Optional<Decision> decision(UUID accountId,String owner,UUID requestId) {
        return jdbc.query("""
                select d.*,r.original_state_json from meta_launch_resolutions d
                join meta_launch_resolution_reviews r on r.id=d.review_id
                where d.request_id=? and d.owner_user_id=? and d.meta_account_id=?
                """,(rs,n)->new Decision(rs.getObject("review_id",UUID.class),rs.getString("decision_fingerprint"),
                new Summary(rs.getObject("review_id",UUID.class),rs.getString("kind"),rs.getString("reason"),rs.getString("actor_user_id"),instant(rs,"decided_at"),report(rs.getString("confirmed_report_json")),failure(rs.getString("original_state_json")))),requestId,owner,accountId).stream().findFirst();
    }
    public Summary summary(UUID accountId,String owner,UUID requestId) { return decision(accountId,owner,requestId).map(Decision::summary).orElse(null); }
    public MetaLaunchVerificationService.Report report(String value) {
        try { return json.readValue(value,MetaLaunchVerificationService.Report.class); }
        catch(Exception e) { throw new IllegalStateException("Nie można odczytać zapisanego wyniku weryfikacji.",e); }
    }
    public Failure failure(String value) {
        try { var state=json.readTree(value);return new Failure(state.path("status").asText(),state.path("currentStep").asText(),state.path("errorMessage").asText(null),state.path("compensationStatus").asText(),state.path("compensationMessage").asText(null)); }
        catch(Exception e) { throw new IllegalStateException("Nie można odczytać pierwotnego stanu zlecenia.",e); }
    }
    private static Instant instant(ResultSet row,String name) throws SQLException { return row.getObject(name,OffsetDateTime.class).toInstant(); }
    private static OffsetDateTime utc(Instant value) { return value.atOffset(ZoneOffset.UTC); }
    public record Review(UUID id,UUID requestId,String owner,UUID accountId,String launchFingerprint,String reportFingerprint,String originalState,String reportJson,Instant createdAt,Instant expiresAt) {}
    public record Decision(UUID reviewId,String fingerprint,Summary summary) {}
    public record Failure(String status,String step,String errorMessage,String compensationStatus,String compensationMessage) {}
    public record Summary(UUID reviewId,String kind,String reason,String actorUserId,Instant decidedAt,MetaLaunchVerificationService.Report report,Failure originalFailure) {}
}
