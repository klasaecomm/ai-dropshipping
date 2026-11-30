package dev.aidropshipping.metaadsexchange.meta.application;

import com.facebook.ads.sdk.APIException;
import io.micrometer.core.instrument.MeterRegistry;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAccountEntity;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.function.Supplier;

@Component
@Slf4j
public class MetaApiRateLimiter {

    private final boolean enabled;
    private final int permitsPerMinute;
    private final int burst;
    private final Duration cooldown;
    private final Clock clock;
    private final MeterRegistry meterRegistry;
    private final Map<String, AccountBucket> buckets = new ConcurrentHashMap<>();
    private final ThreadLocal<ReadBudget> qualityReadBudget = new ThreadLocal<>();
    private final ThreadLocal<String> pacedOperation = new ThreadLocal<>();
    private final ThreadLocal<Boolean> launchReadPacing = new ThreadLocal<>();
    private final ThreadLocal<Supplier<Duration>> launchReadDeadline = new ThreadLocal<>();
    private final ThreadLocal<Boolean> managementPacing = new ThreadLocal<>();

    public MetaApiRateLimiter(
            @Value("${app.meta.rate-limit.enabled:true}") boolean enabled,
            @Value("${app.meta.rate-limit.permits-per-minute:30}") int permitsPerMinute,
            @Value("${app.meta.rate-limit.burst:10}") int burst,
            @Value("${app.meta.rate-limit.cooldown:PT30M}") Duration cooldown,
            Clock clock,
            MeterRegistry meterRegistry
    ) {
        this.enabled = enabled;
        this.permitsPerMinute = Math.max(1, permitsPerMinute);
        this.burst = Math.max(1, burst);
        this.cooldown = cooldown != null && !cooldown.isNegative() && !cooldown.isZero()
                ? cooldown
                : Duration.ofMinutes(30);
        this.clock = clock;
        this.meterRegistry = meterRegistry;
    }

    public <T> T call(MetaAccountEntity account, String operation, MetaApiCall<T> call) throws APIException {
        acquire(account, operation);
        try {
            return call.execute();
        } catch (APIException exception) {
            if (isMetaRateLimit(exception)) {
                throw blockedByMeta(account, operation, exception);
            }
            throw exception;
        } catch (RuntimeException exception) {
            if (isMetaRateLimit(exception)) {
                throw blockedByMeta(account, operation, exception);
            }
            throw exception;
        }
    }

    public <T> T callUnchecked(MetaAccountEntity account, String operation, Supplier<T> call) {
        acquire(account, operation);
        try {
            return call.get();
        } catch (RuntimeException exception) {
            if (isMetaRateLimit(exception)) {
                throw blockedByMeta(account, operation, exception);
            }
            throw exception;
        }
    }

    /** Only source-quality reads may wait for local capacity; provider errors and writes are never retried. */
    public <T> T withQualityReadPacing(Supplier<T> action) {
        if (qualityReadBudget.get() != null) return action.get();
        qualityReadBudget.set(new ReadBudget(Duration.ofSeconds(20)));
        try {
            return action.get();
        } finally {
            qualityReadBudget.remove();
        }
    }

    /** A single bounded budget for fresh launch GETs, including pagination. Never retries a provider response. */
    public <T> T withLaunchReadPacing(MetaApiCall<T> action) throws APIException {
        ReadBudget previous = qualityReadBudget.get();
        Boolean previousScope = launchReadPacing.get();
        if (previous == null) qualityReadBudget.set(new ReadBudget(Duration.ofSeconds(20)));
        launchReadPacing.set(true);
        try { return action.execute(); }
        finally {
            if (previous == null) qualityReadBudget.remove(); else qualityReadBudget.set(previous);
            if (previousScope == null) launchReadPacing.remove(); else launchReadPacing.set(previousScope);
        }
    }

    /**
     * One user-initiated change of a campaign, ad set or ad (status, budget, name): its reads and the write may wait for local
     * permits within one bounded budget. Never waits through a Meta cooldown and never retries a request that reached Meta.
     */
    public <T> T withManagementPacing(MetaApiCall<T> action) throws APIException {
        ReadBudget previous = qualityReadBudget.get();
        Boolean previousScope = managementPacing.get();
        if (previous == null) qualityReadBudget.set(new ReadBudget(Duration.ofSeconds(20)));
        managementPacing.set(true);
        try { return action.execute(); }
        finally {
            if (previous == null) qualityReadBudget.remove(); else qualityReadBudget.set(previous);
            if (previousScope == null) managementPacing.remove(); else managementPacing.set(previousScope);
        }
    }

    /** Share the caller's wall-clock budget with permit waits as well as HTTP requests. */
    public <T> T withLaunchReadPacing(MetaApiCall<T> action, Supplier<Duration> remainingTime) throws APIException {
        Supplier<Duration> previous = launchReadDeadline.get();
        launchReadDeadline.set(previous == null ? remainingTime : () -> {
            Duration outer = previous.get(), inner = remainingTime.get();
            return outer.compareTo(inner) < 0 ? outer : inner;
        });
        try { return withLaunchReadPacing(action); }
        finally {
            if (previous == null) launchReadDeadline.remove(); else launchReadDeadline.set(previous);
        }
    }

    /** Wait only before this one dispatch. Never retry a request that reached the provider. */
    public <T> T callWithLocalWait(MetaAccountEntity account, String operation, MetaApiCall<T> call) throws APIException {
        ReadBudget previous = qualityReadBudget.get();
        String previousOperation = pacedOperation.get();
        qualityReadBudget.set(new ReadBudget(Duration.ofSeconds(20)));
        pacedOperation.set(operation);
        try { return call(account,operation,call); }
        finally {
            if(previous==null) qualityReadBudget.remove(); else qualityReadBudget.set(previous);
            if(previousOperation==null) pacedOperation.remove(); else pacedOperation.set(previousOperation);
        }
    }

    public <T> T callUncheckedWithLocalWait(MetaAccountEntity account, String operation, Supplier<T> call) {
        try { return callWithLocalWait(account,operation,call::get); }
        catch (APIException impossible) { throw new IllegalStateException(impossible); }
    }

    void acquire(MetaAccountEntity account, String operation) {
        if (!enabled || account == null) return;
        String key = accountKey(account);
        AccountBucket bucket = buckets.computeIfAbsent(key, ignored -> new AccountBucket(clock.instant(), burst));
        while (true) {
            Instant now = clock.instant();
            Duration wait = bucket.tryConsume(now, permitsPerMinute, burst);
            if (wait.isZero()) return;
            ReadBudget budget = qualityReadBudget.get();
            if (budget != null && (qualityReadOperation(operation) || (Boolean.TRUE.equals(launchReadPacing.get()) && launchReadOperation(operation)) || (Boolean.TRUE.equals(managementPacing.get()) && managementOperation(operation)) || (operation != null && operation.equals(pacedOperation.get()))) && !bucket.isBlocked(now) && withinLaunchDeadline(wait) && budget.take(wait)) {
                try {
                    waitForPermit(wait);
                    continue;
                } catch (InterruptedException interrupted) {
                    Thread.currentThread().interrupt();
                }
            }
            meterRegistry.counter("meta.api.local_throttled", "operation", operationName(operation)).increment();
            throw MetaApiRateLimitException.refusedLocally(account.getId(), operationName(operation), wait,
                    "Meta API local rate limit reached for account " + account.getMetaAccountId()
                            + ". Retry after " + wait.toSeconds() + " seconds.");
        }
    }

    void waitForPermit(Duration wait) throws InterruptedException {
        Thread.sleep(wait);
    }

    private boolean withinLaunchDeadline(Duration wait) {
        Supplier<Duration> remaining = launchReadDeadline.get();
        return remaining == null || wait.compareTo(remaining.get()) < 0;
    }

    private static boolean qualityReadOperation(String operation) {
        return operation != null && (operation.equals("account.quality-metadata")
                || operation.matches("(?:campaign\\.list|adset\\.account\\.list|ad\\.account\\.list)(?:\\.page)?")
                || operation.matches("insights\\.quality\\.(?:campaign|adset|ad)(?:\\.page)?"));
    }

    private static boolean launchReadOperation(String operation) {
        return operation != null && (operation.equals("campaign.get") || operation.equals("launch.page-promotion.read")
                || operation.matches("(?:adset\\.list|ad\\.list)(?:\\.page)?"));
    }

    private static boolean managementOperation(String operation) {
        return operation != null && operation.matches("(?:campaign|adset|ad)\\.(?:get|update)|adcreative\\.get");
    }

    private static final class ReadBudget {
        private Duration remaining;
        private ReadBudget(Duration remaining) { this.remaining = remaining; }
        private boolean take(Duration wait) {
            if (wait.compareTo(remaining) > 0) return false;
            remaining = remaining.minus(wait);
            return true;
        }
    }

    /** End of the provider cooldown for this account, or null when calls may be sent. */
    public Instant blockedUntil(MetaAccountEntity account) {
        if (!enabled || account == null) {
            return null;
        }
        AccountBucket bucket = buckets.get(accountKey(account));
        return bucket == null ? null : bucket.blockedUntil(clock.instant());
    }

    public boolean isBlocked(MetaAccountEntity account) {
        if (!enabled || account == null) {
            return false;
        }
        AccountBucket bucket = buckets.get(accountKey(account));
        return bucket != null && bucket.isBlocked(clock.instant());
    }

    private MetaApiRateLimitException blockedByMeta(MetaAccountEntity account, String operation, Exception exception) {
        Duration retryAfter = registerMetaRateLimit(account, operation);
        return new MetaApiRateLimitException(
                account != null ? account.getId() : null,
                operationName(operation),
                retryAfter,
                "Meta API rate limit reached for account "
                        + (account != null ? account.getMetaAccountId() : "unknown")
                        + ". Retry after " + retryAfter.toSeconds() + " seconds.",
                exception
        );
    }

    private Duration registerMetaRateLimit(MetaAccountEntity account, String operation) {
        meterRegistry.counter("meta.api.rate_limited", "operation", operationName(operation)).increment();
        if (!enabled || account == null) {
            return cooldown;
        }
        Instant now = clock.instant();
        String key = accountKey(account);
        AccountBucket bucket = buckets.computeIfAbsent(key, ignored -> new AccountBucket(now, burst));
        bucket.blockUntil(now.plus(cooldown), now);
        log.warn("Meta API returned rate limit for account {} during {}. Cooldown until {}",
                account.getMetaAccountId(),
                operationName(operation),
                now.plus(cooldown));
        return cooldown;
    }

    private static boolean isMetaRateLimit(Exception exception) {
        return MetaApiErrorClassifier.isRateLimit(MetaApiErrorClassifier.exceptionPayload(exception));
    }

    private static String accountKey(MetaAccountEntity account) {
        return account.getId() != null ? account.getId().toString() : account.getMetaAccountId();
    }

    private static String operationName(String operation) {
        return operation != null && !operation.isBlank() ? operation : "unknown";
    }

    private static final class AccountBucket {
        private double tokens;
        private Instant refilledAt;
        private Instant blockedUntil;

        private AccountBucket(Instant now, int burst) {
            this.tokens = burst;
            this.refilledAt = now;
        }

        private synchronized Duration tryConsume(Instant now, int permitsPerMinute, int burst) {
            if (blockedUntil != null && now.isBefore(blockedUntil)) {
                return Duration.between(now, blockedUntil);
            }
            refill(now, permitsPerMinute, burst);
            if (tokens >= 1.0d) {
                tokens -= 1.0d;
                return Duration.ZERO;
            }
            double ratePerSecond = permitsPerMinute / 60.0d;
            long waitSeconds = (long) Math.ceil((1.0d - tokens) / ratePerSecond);
            return Duration.ofSeconds(Math.max(1, waitSeconds));
        }

        private synchronized void blockUntil(Instant blockedUntil, Instant now) {
            this.blockedUntil = blockedUntil;
            this.refilledAt = now;
            this.tokens = 0.0d;
        }

        private synchronized Instant blockedUntil(Instant now) {
            return blockedUntil != null && now.isBefore(blockedUntil) ? blockedUntil : null;
        }

        private synchronized boolean isBlocked(Instant now) {
            return blockedUntil != null && now.isBefore(blockedUntil);
        }

        private void refill(Instant now, int permitsPerMinute, int burst) {
            if (now.isBefore(refilledAt)) {
                refilledAt = now;
                return;
            }
            long elapsedMillis = Duration.between(refilledAt, now).toMillis();
            if (elapsedMillis <= 0) {
                return;
            }
            double earnedTokens = elapsedMillis * (permitsPerMinute / 60_000.0d);
            tokens = Math.min(burst, tokens + earnedTokens);
            refilledAt = now;
        }
    }
}
