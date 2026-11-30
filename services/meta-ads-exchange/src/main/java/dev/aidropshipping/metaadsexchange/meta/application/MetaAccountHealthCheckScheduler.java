package dev.aidropshipping.metaadsexchange.meta.application;

import lombok.RequiredArgsConstructor;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAccountEntity;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAccountRepository;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAccountStatus;

@Component
@RequiredArgsConstructor
@ConditionalOnProperty(prefix = "app.meta.account-health-check", name = "enabled", havingValue = "true", matchIfMissing = true)
class MetaAccountHealthCheckScheduler {

    private static final Logger LOGGER = LoggerFactory.getLogger(MetaAccountHealthCheckScheduler.class);

    private final MetaAccountRepository repository;
    private final MetaAccountService accountService;

    @Scheduled(fixedDelayString = "${app.meta.account-health-check-delay-ms:300000}")
    void checkActiveAccounts() {
        repository.findAllByStatus(MetaAccountStatus.ACTIVE)
                .forEach(this::checkAccount);
    }

    private void checkAccount(MetaAccountEntity account) {
        try {
            accountService.healthCheck(account);
        } catch (RuntimeException exception) {
            LOGGER.warn("Meta account health check failed for account {}", account.getId(), exception);
        }
    }
}
