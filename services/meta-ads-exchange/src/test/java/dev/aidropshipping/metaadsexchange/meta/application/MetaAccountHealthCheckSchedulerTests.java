package dev.aidropshipping.metaadsexchange.meta.application;

import org.junit.jupiter.api.Test;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAccountEntity;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAccountRepository;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAccountStatus;

import java.util.List;

import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.inOrder;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

class MetaAccountHealthCheckSchedulerTests {

    private final MetaAccountRepository repository = mock(MetaAccountRepository.class);
    private final MetaAccountService accountService = mock(MetaAccountService.class);
    private final MetaAccountHealthCheckScheduler scheduler = new MetaAccountHealthCheckScheduler(repository, accountService);

    @Test
    void continuesCheckingRemainingAccountsWhenOneAccountFailsUnexpectedly() {
        MetaAccountEntity first = account("user-1", "act_1");
        MetaAccountEntity second = account("user-2", "act_2");
        when(repository.findAllByStatus(MetaAccountStatus.ACTIVE)).thenReturn(List.of(first, second));
        doThrow(new IllegalStateException("Cannot decrypt Meta access token"))
                .when(accountService)
                .healthCheck(first);

        scheduler.checkActiveAccounts();

        var inOrder = inOrder(accountService);
        inOrder.verify(accountService).healthCheck(first);
        inOrder.verify(accountService).healthCheck(second);
    }

    private static MetaAccountEntity account(String ownerUserId, String metaAccountId) {
        return MetaAccountEntity.create(MetaAccountEntity.MetaAccountCreation.builder()
                .ownerUserId(ownerUserId)
                .name("Sandbox")
                .metaAccountId(metaAccountId)
                .encryptedAccessToken("encrypted-token")
                .build());
    }
}
