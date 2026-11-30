package dev.aidropshipping.metaadsexchange.meta.application;

import com.facebook.ads.sdk.APIException;
import com.facebook.ads.sdk.AdAccount;
import org.junit.jupiter.api.Test;
import dev.aidropshipping.metaadsexchange.automation.application.AlertService;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAccountEntity;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAccountRepository;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAccountStatus;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAccountTokenStatus;
import dev.aidropshipping.metaadsexchange.web.dto.MetaAccountCreateRequest;
import dev.aidropshipping.metaadsexchange.web.dto.MetaAccountUpdateRequest;

import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import java.time.Clock;
import java.time.Duration;
import java.util.Optional;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.RETURNS_DEEP_STUBS;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class MetaAccountServiceTests {

    private final MetaAccountRepository repository = mock(MetaAccountRepository.class);
    private final MetaTokenEncryptionService encryptionService = mock(MetaTokenEncryptionService.class);
    private final MetaApiContextFactory contextFactory = mock(MetaApiContextFactory.class);
    private final AlertService alertService = mock(AlertService.class);
    private final MetaApiRateLimiter rateLimiter = new MetaApiRateLimiter(
            false,
            30,
            10,
            Duration.ofMinutes(30),
            Clock.systemUTC(),
            new SimpleMeterRegistry()
    );
    private final MetaAccountService service = new MetaAccountService(
            repository,
            encryptionService,
            contextFactory,
            alertService,
            rateLimiter
    );

    @Test
    void createUpdatesExistingOwnerAccountInsteadOfViolatingUniqueConstraint() {
        MetaAccountEntity existing = MetaAccountEntity.create(MetaAccountEntity.MetaAccountCreation.builder()
                .ownerUserId("test-user")
                .name("Old sandbox")
                .metaAccountId("act_123")
                .currency("USD")
                .timezone("America/New_York")
                .pixelId("old-pixel")
                .encryptedAccessToken("old-token")
                .build());
        existing.markHealthFailed(MetaAccountTokenStatus.INVALID, "bad token");
        when(encryptionService.encrypt("new-token")).thenReturn("encrypted-new-token");
        when(repository.findByOwnerUserIdAndMetaAccountId("test-user", "act_123"))
                .thenReturn(Optional.of(existing));
        when(repository.save(any(MetaAccountEntity.class))).thenAnswer(invocation -> invocation.getArgument(0));

        MetaAccountEntity account = service.create("test-user", new MetaAccountCreateRequest(
                "New sandbox",
                "123",
                "business-1",
                "PLN",
                "Europe/Warsaw",
                "pixel-1",
                "new-token"
        ));

        assertThat(account).isSameAs(existing);
        assertThat(account.getName()).isEqualTo("New sandbox");
        assertThat(account.getMetaAccountId()).isEqualTo("act_123");
        assertThat(account.getEncryptedAccessToken()).isEqualTo("encrypted-new-token");
        assertThat(account.getStatus()).isEqualTo(MetaAccountStatus.ACTIVE);
        assertThat(account.getTokenStatus()).isEqualTo(MetaAccountTokenStatus.UNKNOWN);
        assertThat(account.getLastHealthCheckedAt()).isNull();
        assertThat(account.getLastError()).isNull();
        assertThat(account.getCurrency()).isEqualTo("PLN");
        assertThat(account.getTimezone()).isEqualTo("Europe/Warsaw");
        assertThat(account.getPixelId()).isEqualTo("pixel-1");
        verify(repository).save(existing);
    }

    @Test
    void getForRemoteCallReturnsActiveAccountWithUnknownTokenStatus() {
        MetaAccountEntity account = account("test-user", "act_123");
        when(repository.findByIdAndOwnerUserId(account.getId(), "test-user"))
                .thenReturn(Optional.of(account));

        MetaAccountEntity result = service.getForRemoteCall(account.getId(), "test-user");

        assertThat(result).isSameAs(account);
    }

    @Test
    void updateKeepsExistingEncryptedTokenWhenAccessTokenIsBlank() {
        MetaAccountEntity account = account("test-user", "act_123");
        account.markHealthFailed(MetaAccountTokenStatus.INVALID, "old token failed");
        when(repository.findByIdAndOwnerUserId(account.getId(), "test-user"))
                .thenReturn(Optional.of(account));
        when(repository.findByOwnerUserIdAndMetaAccountId("test-user", "act_456"))
                .thenReturn(Optional.empty());
        when(repository.save(account)).thenReturn(account);

        MetaAccountEntity updated = service.update(account.getId(), "test-user", new MetaAccountUpdateRequest(
                "Prod account",
                "act_ 456",
                "business-1",
                "PLN",
                "Europe/Warsaw",
                "pixel-1",
                "page-1",
                ""
        ));

        assertThat(updated.getName()).isEqualTo("Prod account");
        assertThat(updated.getMetaAccountId()).isEqualTo("act_456");
        assertThat(updated.getEncryptedAccessToken()).startsWith("encrypted-token-");
        assertThat(updated.getBusinessId()).isEqualTo("business-1");
        assertThat(updated.getPixelId()).isEqualTo("pixel-1");
        assertThat(updated.getPageId()).isEqualTo("page-1");
        assertThat(updated.getStatus()).isEqualTo(MetaAccountStatus.ACTIVE);
        assertThat(updated.getTokenStatus()).isEqualTo(MetaAccountTokenStatus.UNKNOWN);
        assertThat(updated.getLastHealthCheckedAt()).isNull();
        assertThat(updated.getLastError()).isNull();
        verify(repository).save(account);
    }

    @Test
    void updateEncryptsNewTokenWhenProvided() {
        MetaAccountEntity account = account("test-user", "act_123");
        when(repository.findByIdAndOwnerUserId(account.getId(), "test-user"))
                .thenReturn(Optional.of(account));
        when(repository.findByOwnerUserIdAndMetaAccountId("test-user", "act_123"))
                .thenReturn(Optional.of(account));
        when(encryptionService.encrypt("new-token")).thenReturn("encrypted-new-token");
        when(repository.save(account)).thenReturn(account);

        MetaAccountEntity updated = service.update(account.getId(), "test-user", new MetaAccountUpdateRequest(
                "Prod account",
                "123",
                null,
                "PLN",
                "Europe/Warsaw",
                null,
                null,
                "new-token"
        ));

        assertThat(updated.getEncryptedAccessToken()).isEqualTo("encrypted-new-token");
        verify(repository).save(account);
    }

    @Test
    void healthCheckKeepsLocalAccountNameAndStoresMetaAccountNameSeparately() throws Exception {
        MetaAccountEntity account = account("test-user", "act_123");
        AdAccount adAccount = mock(AdAccount.class, RETURNS_DEEP_STUBS);
        when(repository.findByIdAndOwnerUserId(account.getId(), "test-user"))
                .thenReturn(Optional.of(account));
        when(contextFactory.adAccountFor(account)).thenReturn(adAccount);
        when(adAccount.get()
                .requestNameField()
                .requestCurrencyField()
                .requestTimezoneNameField()
                .execute())
                .thenReturn(adAccount);
        when(adAccount.getFieldCurrency()).thenReturn("EUR");
        when(adAccount.getFieldTimezoneName()).thenReturn("Europe/Berlin");
        when(adAccount.getFieldName()).thenReturn("Konto Testowe");
        when(repository.save(account)).thenReturn(account);

        MetaAccountEntity result = service.healthCheck(account.getId(), "test-user");

        assertThat(result.getName()).isEqualTo("Sandbox");
        assertThat(result.getMetaAccountName()).isEqualTo("Konto Testowe");
        assertThat(result.getCurrency()).isEqualTo("EUR");
        assertThat(result.getTimezone()).isEqualTo("Europe/Berlin");
        assertThat(result.getStatus()).isEqualTo(MetaAccountStatus.ACTIVE);
        assertThat(result.getTokenStatus()).isEqualTo(MetaAccountTokenStatus.VALID);
        assertThat(result.getLastHealthCheckedAt()).isNotNull();
        verify(repository).save(account);
    }

    @Test
    void healthCheckStoresRuntimeSdkFailureAsInvalidToken() {
        MetaAccountEntity account = account("test-user", "act_123");
        when(repository.findByIdAndOwnerUserId(account.getId(), "test-user"))
                .thenReturn(Optional.of(account));
        when(contextFactory.adAccountFor(account))
                .thenThrow(new IllegalArgumentException("The provided app secret or access token is invalid!"));
        when(repository.save(account)).thenReturn(account);

        MetaAccountEntity result = service.healthCheck(account.getId(), "test-user");

        assertThat(result.getStatus()).isEqualTo(MetaAccountStatus.ERROR);
        assertThat(result.getTokenStatus()).isEqualTo(MetaAccountTokenStatus.INVALID);
        assertThat(result.getLastError()).isEqualTo("The provided app secret or access token is invalid!");
        assertThat(result.getLastHealthCheckedAt()).isNotNull();
        verify(alertService).accountHealthFailed(account);
        verify(repository).save(account);
    }

    @Test
    void healthCheckStoresMetaSdkApiExceptionAsInvalidToken() throws Exception {
        MetaAccountEntity account = account("test-user", "act_123");
        AdAccount adAccount = mock(AdAccount.class, RETURNS_DEEP_STUBS);
        when(repository.findByIdAndOwnerUserId(account.getId(), "test-user"))
                .thenReturn(Optional.of(account));
        when(contextFactory.adAccountFor(account)).thenReturn(adAccount);
        when(adAccount.get()
                .requestNameField()
                .requestCurrencyField()
                .requestTimezoneNameField()
                .execute())
                .thenThrow(new APIException("The provided app secret or access token is invalid!"));
        when(repository.save(account)).thenReturn(account);

        MetaAccountEntity result = service.healthCheck(account.getId(), "test-user");

        assertThat(result.getStatus()).isEqualTo(MetaAccountStatus.ERROR);
        assertThat(result.getTokenStatus()).isEqualTo(MetaAccountTokenStatus.INVALID);
        assertThat(result.getLastError()).isEqualTo("The provided app secret or access token is invalid!");
        assertThat(result.getLastHealthCheckedAt()).isNotNull();
        verify(alertService).accountHealthFailed(account);
        verify(repository).save(account);
    }

    @Test
    void getForRemoteCallRejectsAccountAfterFailedHealthCheck() {
        MetaAccountEntity account = account("test-user", "act_123");
        account.markHealthFailed(MetaAccountTokenStatus.PERMISSION_MISSING, "missing ads_management");
        when(repository.findByIdAndOwnerUserId(account.getId(), "test-user"))
                .thenReturn(Optional.of(account));

        assertThatThrownBy(() -> service.getForRemoteCall(account.getId(), "test-user"))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("tokenStatus=PERMISSION_MISSING");
    }

    @Test
    void getForRemoteCallRejectsInactiveAccountAsNotConfigured() {
        MetaAccountEntity account = account("test-user", "act_123");
        account.deactivate();
        when(repository.findByIdAndOwnerUserId(account.getId(), "test-user"))
                .thenReturn(Optional.of(account));

        assertThatThrownBy(() -> service.getForRemoteCall(account.getId(), "test-user"))
                .isInstanceOf(MetaAdAccountNotConfiguredException.class);
    }

    private static MetaAccountEntity account(String ownerUserId, String metaAccountId) {
        return MetaAccountEntity.create(MetaAccountEntity.MetaAccountCreation.builder()
                .ownerUserId(ownerUserId)
                .name("Sandbox")
                .metaAccountId(metaAccountId)
                .currency("PLN")
                .timezone("Europe/Warsaw")
                .encryptedAccessToken("encrypted-token-" + UUID.randomUUID())
                .build());
    }
}
