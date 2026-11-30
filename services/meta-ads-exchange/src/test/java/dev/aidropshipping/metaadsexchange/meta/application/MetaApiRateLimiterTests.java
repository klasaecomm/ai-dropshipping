package dev.aidropshipping.metaadsexchange.meta.application;

import com.facebook.ads.sdk.APIException;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import org.junit.jupiter.api.Test;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAccountEntity;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicBoolean;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class MetaApiRateLimiterTests {

    private final MutableClock clock = new MutableClock(Instant.parse("2026-06-22T12:00:00Z"));
    private final SimpleMeterRegistry meterRegistry = new SimpleMeterRegistry();

    @Test
    void rejectsCallsAfterLocalAccountBurstIsConsumed() throws Exception {
        MetaApiRateLimiter limiter = new MetaApiRateLimiter(true, 60, 1, Duration.ofMinutes(30), clock, meterRegistry);
        MetaAccountEntity account = account();

        String result = limiter.call(account, "campaign.list", () -> "ok");

        assertThat(result).isEqualTo("ok");
        assertThatThrownBy(() -> limiter.call(account, "campaign.list", () -> "too much"))
                .isInstanceOf(MetaApiRateLimitException.class)
                .hasMessageContaining("local rate limit");
        assertThat(meterRegistry.counter("meta.api.local_throttled", "operation", "campaign.list").count())
                .isEqualTo(1.0d);
    }

    @Test
    void blocksAccountAfterMetaReturnsRequestLimitError() {
        MetaApiRateLimiter limiter = new MetaApiRateLimiter(true, 60, 10, Duration.ofMinutes(30), clock, meterRegistry);
        MetaAccountEntity account = account();
        APIException metaException = new APIException("""
                {"error":{"message":"User request limit reached","code":17,"error_subcode":2446079}}
                """);

        assertThatThrownBy(() -> limiter.call(account, "launch.campaign.create", () -> {
            throw metaException;
        }))
                .isInstanceOf(MetaApiRateLimitException.class)
                .hasMessageContaining("Meta API rate limit reached");
        assertThat(limiter.isBlocked(account)).isTrue();
        assertThat(meterRegistry.counter("meta.api.rate_limited", "operation", "launch.campaign.create").count())
                .isEqualTo(1.0d);

        AtomicBoolean called = new AtomicBoolean(false);
        assertThatThrownBy(() -> limiter.call(account, "launch.adset.create", () -> {
            called.set(true);
            return "unexpected";
        }))
                .isInstanceOf(MetaApiRateLimitException.class)
                .hasMessageContaining("local rate limit");
        assertThat(called).isFalse();
    }

    @Test
    void launchReadScopeWaitsForLocalPermitsAcrossGetsAndPaginationThenCleansUp() throws Exception {
        Instant started=clock.instant();
        MetaApiRateLimiter limiter = new MetaApiRateLimiter(true,30,1,Duration.ofMinutes(30),clock,meterRegistry) {
            @Override void waitForPermit(Duration wait) { clock.instant=clock.instant.plus(wait); }
        };
        var account=account();var calls=new java.util.concurrent.atomic.AtomicInteger();
        limiter.withLaunchReadPacing(()->{
            for(String operation:java.util.List.of("campaign.get","adset.list","adset.list.page","ad.list","ad.list.page"))
                limiter.call(account,operation,calls::incrementAndGet);
            return null;
        });
        assertThat(calls.get()).isEqualTo(5);assertThat(Duration.between(started,clock.instant())).isEqualTo(Duration.ofSeconds(8));
        assertThatThrownBy(()->limiter.call(account,"campaign.get",calls::incrementAndGet)).isInstanceOf(MetaApiRateLimitException.class);
        assertThat(calls.get()).isEqualTo(5);
    }

    @Test
    void nestedLaunchScopesShareOneTwentySecondBudget() throws Exception {
        Instant started=clock.instant();
        MetaApiRateLimiter limiter = new MetaApiRateLimiter(true,6,1,Duration.ofMinutes(30),clock,meterRegistry) {
            @Override void waitForPermit(Duration wait) { clock.instant=clock.instant.plus(wait); }
        };
        var account=account();var calls=new java.util.concurrent.atomic.AtomicInteger();
        assertThatThrownBy(()->limiter.withLaunchReadPacing(()->{
            for(int i=0;i<5;i++)limiter.withLaunchReadPacing(()->limiter.call(account,"campaign.get",calls::incrementAndGet));
            return null;
        })).isInstanceOf(MetaApiRateLimitException.class);
        assertThat(calls.get()).isEqualTo(3);assertThat(Duration.between(started,clock.instant())).isEqualTo(Duration.ofSeconds(20));
        assertThatThrownBy(()->limiter.call(account,"campaign.get",calls::incrementAndGet)).isInstanceOf(MetaApiRateLimitException.class);
    }

    @Test
    void launchReadScopeNeverWaitsToDispatchAWritingOperation() throws Exception {
        MetaApiRateLimiter limiter = new MetaApiRateLimiter(true,60,1,Duration.ofMinutes(30),clock,meterRegistry) {
            @Override void waitForPermit(Duration wait) { throw new AssertionError("No waiting for writes"); }
        };
        var account=account();limiter.call(account,"campaign.get",()->"read");
        assertThatThrownBy(()->limiter.withLaunchReadPacing(()->limiter.call(account,"ad.update",()->{throw new AssertionError("No write dispatch");})))
                .isInstanceOf(MetaApiRateLimitException.class);
    }

    @Test
    void launchReadScopeNeverRetriesProviderErrorsOrWaitsThroughProviderCooldown() {
        MetaApiRateLimiter limiter = new MetaApiRateLimiter(true,60,1,Duration.ofMinutes(30),clock,meterRegistry) {
            @Override void waitForPermit(Duration wait) { throw new AssertionError("No provider cooldown waiting"); }
        };
        var account=account();var calls=new java.util.concurrent.atomic.AtomicInteger();
        assertThatThrownBy(()->limiter.withLaunchReadPacing(()->limiter.call(account,"campaign.get",()->{
            calls.incrementAndGet();throw new APIException("{\"error\":{\"message\":\"User request limit reached\",\"code\":17}}");
        }))).isInstanceOf(MetaApiRateLimitException.class);
        assertThatThrownBy(()->limiter.withLaunchReadPacing(()->limiter.call(account,"campaign.get",calls::incrementAndGet)))
                .isInstanceOf(MetaApiRateLimitException.class);
        assertThat(calls.get()).isEqualTo(1);
    }

    // „Uruchom kampanię” może trafić na pulę zużytą przez odświeżanie co 5 min; bez czekania każdy kraj dostałby od razu
    // „local rate limit… Retry after 1 seconds”. Zmiana stanu czeka na wolne miejsce (odczyt przed, zapis, odczyt po), raz wysyła zapis.
    @Test
    void managementScopeWaitsForLocalPermitsBeforeReadsAndTheWriteAndSendsTheWriteOnce() throws Exception {
        var waited = new java.util.concurrent.atomic.AtomicInteger();
        MetaApiRateLimiter limiter = new MetaApiRateLimiter(true,60,1,Duration.ofMinutes(30),clock,meterRegistry) {
            @Override void waitForPermit(Duration wait) { waited.incrementAndGet(); clock.instant=clock.instant.plus(wait); }
        };
        var account=account();limiter.call(account,"campaign.list",()->"refresh drained the bucket");
        var writes=new java.util.concurrent.atomic.AtomicInteger();
        String out=limiter.withManagementPacing(()->{
            limiter.call(account,"ad.get",()->"before");
            limiter.call(account,"ad.update",writes::incrementAndGet);
            return limiter.call(account,"ad.get",()->"after");
        });
        assertThat(out).isEqualTo("after");
        assertThat(writes.get()).isEqualTo(1);
        assertThat(waited.get()).isEqualTo(3);
    }

    @Test
    void managementScopeNeverWaitsThroughMetaCooldownOrForOtherOperations() throws Exception {
        MetaApiRateLimiter limiter = new MetaApiRateLimiter(true,60,1,Duration.ofMinutes(30),clock,meterRegistry) {
            @Override void waitForPermit(Duration wait) { throw new AssertionError("No waiting"); }
        };
        var account=account();limiter.call(account,"campaign.list",()->"drained");
        assertThatThrownBy(()->limiter.withManagementPacing(()->limiter.call(account,"launch.campaign.create",()->{throw new AssertionError("No dispatch");})))
                .isInstanceOf(MetaApiRateLimitException.class);
        clock.instant=clock.instant.plusSeconds(5);
        assertThatThrownBy(()->limiter.call(account,"campaign.get",()->{throw new APIException("{\"error\":{\"message\":\"User request limit reached\",\"code\":17}}");}))
                .isInstanceOf(MetaApiRateLimitException.class);
        assertThatThrownBy(()->limiter.withManagementPacing(()->limiter.call(account,"campaign.update",()->{throw new AssertionError("No dispatch in cooldown");})))
                .isInstanceOf(MetaApiRateLimitException.class)
                .hasMessageContaining("local rate limit");
    }

    // Odczyty startu kampanii mogą opróżnić lokalny limit przed wgraniem kreacji, a wgranie
    // jako jedyny zapis startu musi wtedy poczekać. Wgranie czeka na miejsce i wysyła plik raz.
    @Test
    void uploadWaitsForALocalPermitAndIsSentOnce() throws Exception {
        var waited = new java.util.concurrent.atomic.AtomicInteger();
        MetaApiRateLimiter limiter = new MetaApiRateLimiter(true,30,1,Duration.ofMinutes(30),clock,meterRegistry) {
            @Override void waitForPermit(Duration wait) { waited.incrementAndGet(); clock.instant=clock.instant.plus(wait); }
        };
        var account=account();limiter.call(account,"campaign.get",()->"launch reads drained the bucket");
        var uploads=new java.util.concurrent.atomic.AtomicInteger();
        limiter.callWithLocalWait(account,"asset.video.upload",uploads::incrementAndGet);
        assertThat(uploads.get()).isEqualTo(1);
        assertThat(waited.get()).isEqualTo(1);
    }

    // Tylko lokalna odmowa dowodzi, że Meta nie dostała żądania; odmowa Meta (także limit) takiej pewności nie daje.
    @Test
    void onlyALocalRefusalIsMarkedAsNeverSent() {
        MetaApiRateLimiter limiter = new MetaApiRateLimiter(true,60,1,Duration.ofMinutes(30),clock,meterRegistry);
        var account=account();
        assertThatThrownBy(()->limiter.call(account,"asset.image.upload",()->{throw new APIException("{\"error\":{\"message\":\"User request limit reached\",\"code\":17}}");}))
                .isInstanceOfSatisfying(MetaApiRateLimitException.class,refused->assertThat(refused.refusedBeforeDispatch()).isFalse());
        var sent=new AtomicBoolean(false);
        // Przerwa Meta trwa dłużej niż budżet oczekiwania, więc także wgranie z oczekiwaniem jest odmawiane lokalnie, bez wysyłki.
        assertThatThrownBy(()->limiter.callWithLocalWait(account,"asset.image.upload",()->{sent.set(true);return "unexpected";}))
                .isInstanceOfSatisfying(MetaApiRateLimitException.class,refused->assertThat(refused.refusedBeforeDispatch()).isTrue());
        assertThat(sent).isFalse();
    }

    private static MetaAccountEntity account() {
        return MetaAccountEntity.create(MetaAccountEntity.MetaAccountCreation.builder()
                .ownerUserId("test-user")
                .name("Sandbox")
                .metaAccountId("act_1000000000000011")
                .currency("PLN")
                .timezone("Europe/Warsaw")
                .encryptedAccessToken("encrypted-token-" + UUID.randomUUID())
                .build());
    }

    private static final class MutableClock extends Clock {
        private Instant instant;

        private MutableClock(Instant instant) {
            this.instant = instant;
        }

        @Override
        public ZoneId getZone() {
            return ZoneId.of("UTC");
        }

        @Override
        public Clock withZone(ZoneId zone) {
            return this;
        }

        @Override
        public Instant instant() {
            return instant;
        }
    }
}
