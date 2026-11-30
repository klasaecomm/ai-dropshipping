package dev.aidropshipping.metaadsexchange.meta.application;

import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import dev.aidropshipping.metaadsexchange.meta.persistence.*;
import java.util.*;

/** Creation receipts survive a worker crash and do not depend on the launch transaction. */
@Service
@RequiredArgsConstructor
public class MetaFullLaunchJournal {
    private final MetaOperationJournal journal;
    private final MetaAccountService accounts;
    private final MetaLibraryAssetImportService imports;
    private final com.fasterxml.jackson.databind.ObjectMapper json;

    @FunctionalInterface public interface Write { String execute() throws Exception; }

    public String create(MetaFullLaunchRequestEntity launch, MetaAccountEntity account, String step,
                         String operation, Object input, Write action) {
        requireAccount(launch, account);
        return journal.performFullLaunch(launch.getOwnerUserId(), launch.getMetaAccountId(), launch.getId(), step, operation,
                Map.of("metaAccountId", account.getMetaAccountId(), "launchPayload", launch.getPayloadJson(), "input", input), () -> {
                    try { return action.execute(); }
                    catch (RuntimeException e) { throw e; }
                    catch (Exception e) { throw new UnconfirmedWriteException(e); }
                });
    }

    public static final class UnconfirmedWriteException extends IllegalStateException {
        public UnconfirmedWriteException(Exception cause) { super(MetaApiErrorClassifier.writeFailureDescription(cause), cause); }
    }

    public List<MetaOperationJournal.Step> steps(MetaFullLaunchRequestEntity launch) {
        return journal.list(launch.getMetaAccountId(), launch.getOwnerUserId(), "full-launch:" + launch.getId());
    }

    public boolean hasUnknown(MetaFullLaunchRequestEntity launch) {
        if (steps(launch).stream().anyMatch(s -> !"COMPLETED".equals(s.status())) || journal.hasUnconfirmedLibraryImports(launch)) return true;
        // A journal receipt alone is insufficient: the linked local asset may be missing,
        // corrupted or rebound. Use the same proof as inspection and worker materialization.
        try {
            var account = accounts.get(launch.getMetaAccountId(), launch.getOwnerUserId());
            requireAccount(launch, account);
            var request = json.readValue(launch.getPayloadJson(), dev.aidropshipping.metaadsexchange.web.dto.MetaFullLaunchRequest.class);
            if (request.libraryAssets() == null || request.libraryAssets().isEmpty()) return false;
            for (var entry : request.libraryAssets().entrySet())
                imports.recover(account, launch.getOwnerUserId(), new CreativeLibrarySourceClient.Selection(
                        UUID.fromString(request.productId()), entry.getKey(), entry.getValue().renderUrl()), entry.getValue().checksum());
            return false;
        } catch (Exception invalid) { return true; }
    }

    public static void requireAccount(MetaFullLaunchRequestEntity launch, MetaAccountEntity account) {
        if (launch.getExecutionMetaAccountId() == null)
            throw new IllegalStateException("To zlecenie powstało przed trwałym zapisem operacji. Wymaga sprawdzenia dotychczasowych wyników przed ponowieniem.");
        if (!launch.getMetaAccountId().equals(account.getId()) || !launch.getOwnerUserId().equals(account.getOwnerUserId())
                || !launch.getExecutionMetaAccountId().equals(account.getMetaAccountId()))
            throw new IllegalStateException("Konto Meta zmieniło się od przyjęcia zlecenia. Nie można kontynuować na innym koncie.");
        MetaLaunchConfiguration.requireMatches(launch, account);
    }
}
