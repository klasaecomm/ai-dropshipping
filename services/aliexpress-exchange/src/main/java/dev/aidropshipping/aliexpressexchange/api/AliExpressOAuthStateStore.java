package dev.aidropshipping.aliexpressexchange.api;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.sql.Timestamp;
import java.time.Clock;
import java.util.Base64;
import java.util.HexFormat;
import lombok.RequiredArgsConstructor;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

@Component
@RequiredArgsConstructor
public class AliExpressOAuthStateStore {
    public static final int TTL_SECONDS = 600;
    private final JdbcTemplate jdbc;
    private final Clock clock;
    private final SecureRandom random = new SecureRandom();

    @Transactional
    public String issue() {
        byte[] nonce = new byte[32]; random.nextBytes(nonce);
        String state = Base64.getUrlEncoder().withoutPadding().encodeToString(nonce);
        jdbc.update("DELETE FROM aliexpress_oauth_authorizations WHERE expires_at < ?",Timestamp.from(clock.instant()));
        jdbc.update("INSERT INTO aliexpress_oauth_authorizations(state_hash,expires_at) VALUES (?,?)",hash(state),Timestamp.from(clock.instant().plusSeconds(TTL_SECONDS)));
        return state;
    }

    @Transactional
    public void consume(String state) {
        if (state == null || !state.matches("[A-Za-z0-9_-]{43}")) throw new AliExpressOAuthStateException();
        int updated = jdbc.update("UPDATE aliexpress_oauth_authorizations SET consumed_at=? WHERE state_hash=? AND consumed_at IS NULL AND expires_at>?",
                Timestamp.from(clock.instant()),hash(state),Timestamp.from(clock.instant()));
        if (updated != 1) throw new AliExpressOAuthStateException();
    }
    private String hash(String value) {
        try { return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8))); }
        catch (java.security.NoSuchAlgorithmException impossible) { throw new IllegalStateException("SHA-256 unavailable",impossible); }
    }
}
