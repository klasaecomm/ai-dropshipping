package dev.aidropshipping.aliexpressexchange.domain.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.Optional;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import dev.aidropshipping.aliexpressexchange.domain.model.AliExpressOAuthToken;
import dev.aidropshipping.aliexpressexchange.domain.port.AliExpressOAuthPort;
import dev.aidropshipping.aliexpressexchange.infrastructure.aliexpress.AliExpressApiProperties;
import dev.aidropshipping.aliexpressexchange.infrastructure.persistence.AliExpressOAuthTokenEntity;
import dev.aidropshipping.aliexpressexchange.infrastructure.persistence.JpaAliExpressOAuthTokenRepository;

class AliExpressOAuthTokenServiceTest {

    private static final Instant NOW = Instant.parse("2026-07-01T13:00:00Z");

    @Test
    void refreshesAccessTokenWhenItExpiresWithinRefreshWindow() {
        JpaAliExpressOAuthTokenRepository repository = mock(JpaAliExpressOAuthTokenRepository.class);
        AliExpressOAuthPort oAuthPort = mock(AliExpressOAuthPort.class);
        AliExpressOAuthTokenEntity existing = tokenEntity(
                "old-access-token",
                "old-refresh-token",
                NOW.plusSeconds(60),
                NOW.plusSeconds(3600)
        );
        when(repository.findById("default")).thenReturn(Optional.of(existing));
        when(oAuthPort.refreshAccessToken("old-refresh-token")).thenReturn(new AliExpressOAuthToken(
                "new-access-token",
                "new-refresh-token",
                86400,
                172800,
                "seller@example.com",
                "buyerApp",
                "seller-1",
                "user-1",
                "{}"
        ));
        AliExpressOAuthTokenService service = new AliExpressOAuthTokenService(
                repository,
                oAuthPort,
                properties(),
                Clock.fixed(NOW, ZoneOffset.UTC)
        );

        String accessToken = service.currentAccessToken();

        assertThat(accessToken).isEqualTo("new-access-token");
        ArgumentCaptor<AliExpressOAuthTokenEntity> captor = ArgumentCaptor.forClass(AliExpressOAuthTokenEntity.class);
        verify(repository).save(captor.capture());
        assertThat(captor.getValue().getAccessToken()).isEqualTo("new-access-token");
        assertThat(captor.getValue().getRefreshToken()).isEqualTo("new-refresh-token");
        assertThat(captor.getValue().getAccessTokenExpiresAt()).isEqualTo(NOW.plusSeconds(86400));
    }

    @Test
    void seedsTokenFromPropertiesWhenDatabaseIsEmpty() {
        JpaAliExpressOAuthTokenRepository repository = mock(JpaAliExpressOAuthTokenRepository.class);
        when(repository.existsById("default")).thenReturn(false);
        AliExpressOAuthTokenService service = new AliExpressOAuthTokenService(
                repository,
                mock(AliExpressOAuthPort.class),
                new AliExpressApiProperties(
                        "https://api-sg.aliexpress.com/sync",
                        "app-key",
                        "app-secret",
                        "env-access-token",
                        "env-refresh-token",
                        86400,
                        172800,
                        "json",
                        "2.0",
                        "sha256"
                ),
                Clock.fixed(NOW, ZoneOffset.UTC)
        );

        service.seedFromPropertiesIfEmpty();

        ArgumentCaptor<AliExpressOAuthTokenEntity> captor = ArgumentCaptor.forClass(AliExpressOAuthTokenEntity.class);
        verify(repository).save(captor.capture());
        assertThat(captor.getValue().getAccessToken()).isEqualTo("env-access-token");
        assertThat(captor.getValue().getRefreshToken()).isEqualTo("env-refresh-token");
    }

    private AliExpressOAuthTokenEntity tokenEntity(
            String accessToken,
            String refreshToken,
            Instant accessTokenExpiresAt,
            Instant refreshTokenExpiresAt
    ) {
        AliExpressOAuthTokenEntity entity = new AliExpressOAuthTokenEntity();
        entity.setTokenKey("default");
        entity.setAccessToken(accessToken);
        entity.setRefreshToken(refreshToken);
        entity.setAccessTokenExpiresAt(accessTokenExpiresAt);
        entity.setRefreshTokenExpiresAt(refreshTokenExpiresAt);
        entity.setUpdatedAt(NOW);
        return entity;
    }

    private AliExpressApiProperties properties() {
        return new AliExpressApiProperties(
                "https://api-sg.aliexpress.com/sync",
                "app-key",
                "app-secret",
                "",
                "",
                86400,
                172800,
                "json",
                "2.0",
                "sha256"
        );
    }
}
