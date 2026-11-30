package dev.aidropshipping.aliexpressexchange.infrastructure.persistence;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import java.time.Instant;
import lombok.Getter;
import lombok.Setter;

@Entity
@Getter
@Setter
@Table(name = "aliexpress_oauth_tokens")
public class AliExpressOAuthTokenEntity {

    @Id
    @Column(name = "token_key", nullable = false, length = 64)
    private String tokenKey;

    @Column(name = "access_token", nullable = false, length = 2048)
    private String accessToken;

    @Column(name = "refresh_token", length = 2048)
    private String refreshToken;

    @Column(name = "access_token_expires_at")
    private Instant accessTokenExpiresAt;

    @Column(name = "refresh_token_expires_at")
    private Instant refreshTokenExpiresAt;

    @Column(name = "account")
    private String account;

    @Column(name = "account_platform")
    private String accountPlatform;

    @Column(name = "seller_id")
    private String sellerId;

    @Column(name = "user_id")
    private String userId;

    @Column(name = "raw_response", columnDefinition = "TEXT")
    private String rawResponse;

    @Column(name = "updated_at", nullable = false)
    private Instant updatedAt;
}
