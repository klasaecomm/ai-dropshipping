package dev.aidropshipping.aliexpressexchange.domain.service;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.context.event.EventListener;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import dev.aidropshipping.aliexpressexchange.domain.model.AliExpressOAuthToken;
import dev.aidropshipping.aliexpressexchange.domain.port.AliExpressOAuthPort;
import dev.aidropshipping.aliexpressexchange.infrastructure.aliexpress.AliExpressApiException;
import dev.aidropshipping.aliexpressexchange.infrastructure.aliexpress.AliExpressApiProperties;
import dev.aidropshipping.aliexpressexchange.infrastructure.aliexpress.AliExpressAccessTokenProvider;
import dev.aidropshipping.aliexpressexchange.infrastructure.persistence.AliExpressOAuthTokenEntity;
import dev.aidropshipping.aliexpressexchange.infrastructure.persistence.JpaAliExpressOAuthTokenRepository;

@Service
@RequiredArgsConstructor
@Slf4j
public class AliExpressOAuthTokenService implements AliExpressAccessTokenProvider {

    private static final String TOKEN_KEY = "default";
    private static final String PLACEHOLDER_VALUE = "change-me";
    private static final Duration REFRESH_WINDOW = Duration.ofMinutes(30);

    private final JpaAliExpressOAuthTokenRepository repository;
    private final AliExpressOAuthPort oAuthPort;
    private final AliExpressApiProperties properties;
    private final Clock clock;

    @Override
    @Transactional
    public String currentAccessToken() {
        seedFromPropertiesIfEmpty();
        AliExpressOAuthTokenEntity token = repository.findById(TOKEN_KEY)
                .orElseThrow(() -> new AliExpressApiException("AliExpress access token is required"));
        refreshIfNeeded(token);
        return token.getAccessToken();
    }

    @Transactional
    public AliExpressOAuthToken store(AliExpressOAuthToken token) {
        saveToken(token, clock.instant());
        return token;
    }

    @Scheduled(fixedDelayString = "${aliexpress.api.token-refresh.check-delay:PT15M}")
    @Transactional
    public void refreshScheduled() {
        repository.findById(TOKEN_KEY).ifPresent(this::refreshIfNeeded);
    }

    @EventListener(ApplicationReadyEvent.class)
    @Transactional
    public void seedFromPropertiesIfEmpty() {
        if (repository.existsById(TOKEN_KEY) || isBlankOrPlaceholder(properties.accessToken())) {
            return;
        }
        Instant now = clock.instant();
        AliExpressOAuthTokenEntity entity = new AliExpressOAuthTokenEntity();
        entity.setTokenKey(TOKEN_KEY);
        entity.setAccessToken(properties.accessToken());
        entity.setRefreshToken(blankToNull(properties.refreshToken()));
        entity.setAccessTokenExpiresAt(expiresAt(now, properties.accessTokenExpiresIn()));
        entity.setRefreshTokenExpiresAt(expiresAt(now, properties.refreshTokenExpiresIn()));
        entity.setUpdatedAt(now);
        repository.save(entity);
        log.info(
                "aliexpress_oauth stage=token_seeded accessTokenExpiresAt={} refreshTokenConfigured={}",
                entity.getAccessTokenExpiresAt(),
                entity.getRefreshToken() != null
        );
    }

    private void refreshIfNeeded(AliExpressOAuthTokenEntity token) {
        Instant now = clock.instant();
        if (token.getAccessTokenExpiresAt() == null || token.getAccessTokenExpiresAt().isAfter(now.plus(REFRESH_WINDOW))) {
            return;
        }
        if (isBlankOrPlaceholder(token.getRefreshToken())) {
            throw new AliExpressApiException("AliExpress refresh token is required to refresh expired access token");
        }
        if (token.getRefreshTokenExpiresAt() != null && !token.getRefreshTokenExpiresAt().isAfter(now)) {
            throw new AliExpressApiException("AliExpress refresh token expired; reauthorize the application");
        }
        log.info(
                "aliexpress_oauth stage=token_refresh_started accessTokenExpiresAt={} refreshTokenExpiresAt={}",
                token.getAccessTokenExpiresAt(),
                token.getRefreshTokenExpiresAt()
        );
        AliExpressOAuthToken refreshed = oAuthPort.refreshAccessToken(token.getRefreshToken());
        saveToken(refreshed, now);
        log.info(
                "aliexpress_oauth stage=token_refresh_completed accessTokenExpiresAt={} refreshTokenExpiresAt={}",
                expiresAt(now, refreshed.expiresIn()),
                expiresAt(now, refreshed.refreshExpiresIn())
        );
    }

    private void saveToken(AliExpressOAuthToken token, Instant now) {
        AliExpressOAuthTokenEntity entity = repository.findById(TOKEN_KEY).orElseGet(() -> {
            AliExpressOAuthTokenEntity created = new AliExpressOAuthTokenEntity();
            created.setTokenKey(TOKEN_KEY);
            return created;
        });
        entity.setAccessToken(token.accessToken());
        entity.setRefreshToken(blankToNull(token.refreshToken()));
        entity.setAccessTokenExpiresAt(expiresAt(now, token.expiresIn()));
        entity.setRefreshTokenExpiresAt(expiresAt(now, token.refreshExpiresIn()));
        entity.setAccount(blankToNull(token.account()));
        entity.setAccountPlatform(blankToNull(token.accountPlatform()));
        entity.setSellerId(blankToNull(token.sellerId()));
        entity.setUserId(blankToNull(token.userId()));
        entity.setRawResponse(token.rawResponse());
        entity.setUpdatedAt(now);
        repository.save(entity);
    }

    private static Instant expiresAt(Instant now, long seconds) {
        return seconds <= 0 ? null : now.plusSeconds(seconds);
    }

    private static boolean isBlankOrPlaceholder(String value) {
        return value == null || value.isBlank() || PLACEHOLDER_VALUE.equals(value);
    }

    private static String blankToNull(String value) {
        return value == null || value.isBlank() || PLACEHOLDER_VALUE.equals(value) ? null : value;
    }
}
