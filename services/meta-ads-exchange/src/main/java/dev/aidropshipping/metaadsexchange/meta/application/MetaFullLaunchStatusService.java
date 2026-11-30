package dev.aidropshipping.metaadsexchange.meta.application;

import com.facebook.ads.sdk.*;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import dev.aidropshipping.metaadsexchange.meta.persistence.*;
import java.util.Map;
import java.util.concurrent.atomic.AtomicBoolean;

/** Status receipts belong to a retry round: a later pause must never reuse an earlier activation. */
@Service
@RequiredArgsConstructor
public class MetaFullLaunchStatusService {
    private final MetaOperationJournal journal;
    private final MetaApiContextFactory contexts;
    private final MetaApiRateLimiter limiter;

    public enum Kind { CAMPAIGN, ADSET, AD }

    public void set(MetaFullLaunchRequestEntity launch, MetaAccountEntity account, Kind kind, String id, boolean active) {
        MetaFullLaunchJournal.requireAccount(launch, account);
        if (id == null || id.isBlank()) throw new IllegalArgumentException("Brakuje identyfikatora obiektu Meta.");
        String desired = active ? "ACTIVE" : "PAUSED";
        String step = "status:" + launch.getRetryAttempts() + ":" + desired + ":" + kind + ":" + id;
        var executed = new AtomicBoolean();
        journal.performFullLaunch(launch.getOwnerUserId(), launch.getMetaAccountId(), launch.getId(), step,
                "FULL_LAUNCH_" + kind + "_" + desired,
                Map.of("metaAccountId", account.getMetaAccountId(), "launchPayload", launch.getPayloadJson(),
                        "targetId", id, "kind", kind.name(), "status", desired, "round", launch.getRetryAttempts()), () -> {
                    executed.set(true);
                    try {
                        String current = read(account, kind, id);
                        if (!desired.equals(current)) {
                            if (active && !"PAUSED".equals(current))
                                throw new IllegalStateException("Obiekt Meta nie jest gotowy do aktywacji: " + current);
                            update(account, kind, id, active);
                            requireStatus(desired, read(account, kind, id));
                        }
                        return id;
                    } catch (APIException e) {
                        throw new IllegalStateException("Meta nie potwierdziła zmiany statusu obiektu.", e);
                    }
                });
        // A durable receipt describes an earlier observation, not necessarily the current provider state.
        if (!executed.get()) {
            try { requireStatus(desired, read(account, kind, id)); }
            catch (APIException | RuntimeException e) {
                // Keep the conflict after the launch transaction rolls back; a scheduled retry must not overwrite it.
                journal.performFullLaunch(launch.getOwnerUserId(), launch.getMetaAccountId(), launch.getId(),
                        "conflict:" + step, "FULL_LAUNCH_STATUS_CONFLICT",
                        Map.of("metaAccountId", account.getMetaAccountId(), "launchPayload", launch.getPayloadJson(),
                                "targetId", id, "status", desired, "receipt", step), () -> {
                            throw new IllegalStateException("Nie można potwierdzić zapisanego statusu Meta. Wymaga sprawdzenia.", e);
                        });
            }
        }
    }

    private static void requireStatus(String desired, String actual) {
        if (!desired.equals(actual)) throw new IllegalStateException("Status Meta zmienił się od potwierdzenia operacji. Wymaga sprawdzenia.");
    }

    private String read(MetaAccountEntity account, Kind kind, String id) throws APIException {
        var context = contexts.apiContextFor(account);
        String[] observed = limiter.callWithLocalWait(account, "launch.status.read", () -> switch (kind) {
            case CAMPAIGN -> {
                var value = new Campaign(id, context).get().requestIdField().requestAccountIdField().requestStatusField().execute();
                yield new String[]{value.getId(), value.getFieldAccountId(), value.getFieldStatus() == null ? null : value.getFieldStatus().toString()};
            }
            case ADSET -> {
                var value = new AdSet(id, context).get().requestIdField().requestAccountIdField().requestStatusField().execute();
                yield new String[]{value.getId(), value.getFieldAccountId(), value.getFieldStatus() == null ? null : value.getFieldStatus().toString()};
            }
            case AD -> {
                var value = new Ad(id, context).get().requestIdField().requestAccountIdField().requestStatusField().execute();
                yield new String[]{value.getId(), value.getFieldAccountId(), value.getFieldStatus() == null ? null : value.getFieldStatus().toString()};
            }
        });
        String physical = account.getMetaAccountId().replaceFirst("^act_", "");
        if (!id.equals(observed[0]) || !physical.equals(observed[1]) || observed[2] == null)
            throw new IllegalStateException("Odczytany obiekt lub jego konto nie odpowiada zapisanej operacji.");
        return observed[2];
    }

    private void update(MetaAccountEntity account, Kind kind, String id, boolean active) throws APIException {
        var context = contexts.apiContextFor(account);
        limiter.callWithLocalWait(account, "launch.status.update", () -> switch (kind) {
            case CAMPAIGN -> new Campaign(id, context).update().setStatus(active ? Campaign.EnumStatus.VALUE_ACTIVE : Campaign.EnumStatus.VALUE_PAUSED).execute();
            case ADSET -> new AdSet(id, context).update().setStatus(active ? AdSet.EnumStatus.VALUE_ACTIVE : AdSet.EnumStatus.VALUE_PAUSED).execute();
            case AD -> new Ad(id, context).update().setStatus(active ? Ad.EnumStatus.VALUE_ACTIVE : Ad.EnumStatus.VALUE_PAUSED).execute();
        });
    }
}
