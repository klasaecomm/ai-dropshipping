package dev.aidropshipping.metaadsexchange.meta.application;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import dev.aidropshipping.metaadsexchange.meta.domain.MetaCreativeFormat;
import dev.aidropshipping.metaadsexchange.config.meta.MetaBusinessSdkProperties;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAssetRepository;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaCreativeRepository;
import dev.aidropshipping.metaadsexchange.web.dto.MetaCreativeCreateRequest;

import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import java.time.Clock;
import java.time.Duration;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;

class MetaCreativeServiceTests {

    private static final UUID ACCOUNT_ID = UUID.fromString("9a61c623-6283-4b7d-a799-14372e7f0f03");

    private final MetaAccountService accountService = mock(MetaAccountService.class);
    private final MetaAssetRepository assetRepository = mock(MetaAssetRepository.class);
    private final MetaCreativeRepository creativeRepository = mock(MetaCreativeRepository.class);
    private final MetaApiRateLimiter rateLimiter = new MetaApiRateLimiter(
            false,
            30,
            10,
            Duration.ofMinutes(30),
            Clock.systemUTC(),
            new SimpleMeterRegistry()
    );
    private final MetaCreativeService service = new MetaCreativeService(
            accountService,
            assetRepository,
            creativeRepository,
            mock(MetaApiContextFactory.class),
            new MetaBusinessSdkProperties(null, null, null, null, null, false, false, true, false, null, 0),
            rateLimiter
    );

    @Test
    void rejectsMissingRequestBeforeResolvingAccount() {
        assertThatThrownBy(() -> service.create(ACCOUNT_ID, "test-user", null))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("request is required");

        verify(accountService, never()).getForRemoteCall(any(), any());
        verify(creativeRepository, never()).save(any());
    }

    @Test
    void rejectsInvalidLandingUrlBeforeResolvingAccount() {
        assertThatThrownBy(() -> service.create(ACCOUNT_ID, "test-user", new MetaCreativeCreateRequest(
                UUID.randomUUID(),
                "Creative",
                "Headline",
                "Primary text",
                "Description",
                "LEARN_MORE",
                "/relative"
        )))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("landingUrl");

        verify(accountService, never()).getForRemoteCall(any(), any());
        verify(assetRepository, never()).findByIdAndOwnerUserIdAndMetaAccountId(any(), any(), any());
        verify(creativeRepository, never()).save(any());
    }

    @ParameterizedTest
    @ValueSource(strings = {"javascript:alert(1)?x={{product.url}}", "{{product.url}}?q=bad value", "{{product.url}"})
    void rejectsInvalidCatalogUrlBeforeResolvingAccount(String landingUrl) {
        assertThatThrownBy(() -> service.create(ACCOUNT_ID, "test-user", new MetaCreativeCreateRequest(
                null, "DPA creative", null, null, null, "SHOP_NOW", landingUrl,
                MetaCreativeFormat.DPA_CATALOG, null, null, "catalog-1", "product-set-1"
        )))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("landingUrl");
        verify(accountService, never()).getForRemoteCall(any(), any());
        verify(creativeRepository, never()).save(any());
    }

    @Test
    void rejectsInvalidCallToActionBeforeResolvingAccount() {
        assertThatThrownBy(() -> service.create(ACCOUNT_ID, "test-user", new MetaCreativeCreateRequest(
                UUID.randomUUID(),
                "Creative",
                "Headline",
                "Primary text",
                "Description",
                "LEARN MORE",
                "https://example.com"
        )))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("call-to-action token");

        verify(accountService, never()).getForRemoteCall(any(), any());
        verify(assetRepository, never()).findByIdAndOwnerUserIdAndMetaAccountId(any(), any(), any());
        verify(creativeRepository, never()).save(any());
    }
}
