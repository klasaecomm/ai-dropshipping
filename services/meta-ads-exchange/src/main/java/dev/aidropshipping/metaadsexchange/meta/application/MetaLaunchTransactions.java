package dev.aidropshipping.metaadsexchange.meta.application;

import lombok.RequiredArgsConstructor;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionTemplate;
import java.util.UUID;
import java.util.function.Supplier;

@Service
@RequiredArgsConstructor
public class MetaLaunchTransactions {
    private final PlatformTransactionManager manager;
    private final JdbcTemplate jdbc;

    public <T> T commit(Supplier<T> work) {
        var tx = new TransactionTemplate(manager);
        tx.setPropagationBehavior(TransactionDefinition.PROPAGATION_REQUIRES_NEW);
        return tx.execute(status -> work.get());
    }

    /** Serialize even the first insert: SELECT FOR UPDATE cannot lock an absent row. */
    public void serializeRequest(String owner, UUID accountId, String key) {
        if (key == null || key.isBlank()) return;
        if (!org.springframework.transaction.support.TransactionSynchronizationManager.isActualTransactionActive())
            throw new IllegalStateException("Request serialization requires the acceptance transaction");
        // Length prefixes avoid ambiguities between the three identity components.
        String identity = owner.length() + ":" + owner + ":" + accountId + ":" + key;
        jdbc.query("SELECT pg_advisory_xact_lock(hashtextextended(?, 183))", rs -> {}, identity);
    }
}
