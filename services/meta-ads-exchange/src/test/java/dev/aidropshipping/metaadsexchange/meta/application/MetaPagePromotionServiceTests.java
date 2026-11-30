package dev.aidropshipping.metaadsexchange.meta.application;

import com.fasterxml.jackson.databind.ObjectMapper;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import dev.aidropshipping.metaadsexchange.config.meta.MetaBusinessSdkProperties;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAccountEntity;

import java.time.*;
import java.util.Map;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicLong;
import java.util.concurrent.atomic.AtomicReference;

import static org.assertj.core.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

class MetaPagePromotionServiceTests {
    private final MetaGraphApiClient graph=mock(MetaGraphApiClient.class);
    private final MetaTokenEncryptionService encryption=mock(MetaTokenEncryptionService.class);
    private final MetaBusinessSdkProperties properties=new MetaBusinessSdkProperties("fixture-secret",null,null,null,null,false,false,true,true,null,0);
    private final MetaAccountEntity account=MetaAccountEntity.create(MetaAccountEntity.MetaAccountCreation.builder()
            .ownerUserId("fixture-owner").name("Fixture").metaAccountId("act_123").pageId("999").encryptedAccessToken("encrypted").build());
    private final MetaApiRateLimiter limiter=new MetaApiRateLimiter(false,30,10,Duration.ofMinutes(30),Clock.systemUTC(),new SimpleMeterRegistry());
    private MetaPagePromotionService service() { return service(limiter,System::nanoTime); }
    private MetaPagePromotionService service(MetaApiRateLimiter rate,java.util.function.LongSupplier nano) {
        when(encryption.decrypt("encrypted")).thenReturn("fixture-token");
        return new MetaPagePromotionService(graph,encryption,rate,properties,new ObjectMapper(),nano);
    }
    private void response(String... json) { when(graph.get(eq("/act_123/promote_pages"),eq("fixture-token"),anyMap(),any(Duration.class))).thenReturn(json[0],java.util.Arrays.copyOfRange(json,1,json.length)); }

    @Test void pageFoundOnSecondPageUsesSameAccountPathAndOnlyTheCursor() {
        response("{\"data\":[{\"id\":\"100\"}],\"paging\":{\"next\":\"https://untrusted.invalid/steal?access_token=bad\",\"cursors\":{\"after\":\"cursor+&value=1\"}}}","{\"data\":[{\"id\":\"999\"}]}");
        assertThat(service().check(account).status()).isEqualTo(MetaPagePromotionService.Status.ELIGIBLE);
        var calls=org.mockito.ArgumentCaptor.forClass(Map.class);
        verify(graph,times(2)).get(eq("/act_123/promote_pages"),eq("fixture-token"),calls.capture(),any(Duration.class));
        assertThat(calls.getAllValues().get(0)).doesNotContainKey("after").doesNotContainKey("access_token");
        assertThat(calls.getAllValues().get(1)).containsEntry("after","cursor+&value=1").containsKey("appsecret_proof");
    }
    @Test void cursorOnlyPaginationDoesNotDeclareAbsenceTooEarly() {
        response("{\"data\":[{\"id\":\"100\"}],\"paging\":{\"cursors\":{\"after\":\"cursor\"}}}","{\"data\":[{\"id\":\"999\"}]}");
        assertThat(service().check(account).status()).isEqualTo(MetaPagePromotionService.Status.ELIGIBLE);
    }
    @ParameterizedTest @ValueSource(strings={"{\"data\":[]}","{\"data\":[{\"id\":\"100\"}]}"})
    void absenceRequiresACompleteRead(String response) {
        response(response); assigned("{\"data\":[]}"); var result=service().check(account);
        assertThat(result.status()).isEqualTo(MetaPagePromotionService.Status.ABSENT);
        assertThat(result.code()).isEqualTo("PAGE_NOT_PROMOTABLE");
        assertThat(result.pageId()).isEqualTo("999");
    }
    private void assigned(String... json) { when(graph.get(eq("/me/accounts"),eq("fixture-token"),anyMap(),any(Duration.class))).thenReturn(json[0],java.util.Arrays.copyOfRange(json,1,json.length)); }

    @Test void newPageWithAdvertisingTaskIsEligibleBeforeItAppearsInPromotedPages() {
        response("{\"data\":[]}"); assigned("{\"data\":[{\"id\":\"999\",\"tasks\":[\"ANALYZE\",\"ADVERTISE\"]}]}");
        assertThat(service().check(account).status()).isEqualTo(MetaPagePromotionService.Status.ELIGIBLE);
        var calls=org.mockito.ArgumentCaptor.forClass(Map.class);
        verify(graph).get(eq("/me/accounts"),eq("fixture-token"),calls.capture(),any(Duration.class));
        assertThat(calls.getValue()).containsEntry("fields","id,tasks").containsKey("appsecret_proof").doesNotContainKey("access_token");
    }
    @ParameterizedTest @ValueSource(strings={"{\"data\":[]}","{\"data\":[{\"id\":\"100\",\"tasks\":[\"ADVERTISE\"]}]}","{\"data\":[{\"id\":\"999\",\"tasks\":[\"ANALYZE\"]}]}","{\"data\":[{\"id\":\"999\",\"tasks\":[]}]}","{\"data\":[{\"id\":\"999\",\"tasks\":[\"MANAGE\"]}]}"})
    void onlyAdvertisingAccessToExactPageCanResolveAbsence(String pages) {
        response("{\"data\":[]}"); assigned(pages);
        assertThat(service().check(account).status()).isEqualTo(MetaPagePromotionService.Status.ABSENT);
    }
    @ParameterizedTest @ValueSource(strings={"{}","{\"error\":{\"code\":10}}","{\"data\":[{\"id\":\"999\"}]}","{\"data\":[{\"id\":\"999\",\"tasks\":\"ADVERTISE\"}]}","{\"data\":[{\"id\":\"999\",\"tasks\":[\"ADVERTISE\",1]}]}","{\"data\":[],\"paging\":{\"next\":true}}"})
    void malformedAssignmentIsUnverified(String pages) {
        response("{\"data\":[]}"); assigned(pages);
        assertThat(service().check(account).status()).isEqualTo(MetaPagePromotionService.Status.UNVERIFIED);
    }
    // Strona marki: ta sama weryfikacja, ale dla Strony ze zlecenia zamiast Strony konta.
    @Test void requestedBrandPageIsCheckedInsteadOfTheAccountPage() {
        response("{\"data\":[{\"id\":\"999\"}]}"); assigned("{\"data\":[{\"id\":\"999\",\"tasks\":[\"ANALYZE\",\"ADVERTISE\"]}]}");
        var absent=service().check(account,"1000000000000001");
        assertThat(absent.status()).isEqualTo(MetaPagePromotionService.Status.ABSENT);
        assertThat(absent.pageId()).isEqualTo("1000000000000001");
        assertThatThrownBy(()->service().requireEligible(account,"1000000000000001")).isInstanceOf(MetaPagePromotionService.Blocked.class).hasMessageContaining("PAGE_NOT_PROMOTABLE");
        // Bez Strony w zleceniu — Strona konta, jak dotąd.
        assertThat(service().check(account,null).status()).isEqualTo(MetaPagePromotionService.Status.ELIGIBLE);
        assertThat(service().check(account,null).pageId()).isEqualTo("999");
    }
    @Test void brandPageAssignedWithAdvertiseTaskIsEligible() {
        response("{\"data\":[{\"id\":\"999\"}]}"); assigned("{\"data\":[{\"id\":\"1000000000000001\",\"tasks\":[\"ADVERTISE\"]}]}");
        assertThat(service().check(account,"1000000000000001").status()).isEqualTo(MetaPagePromotionService.Status.ELIGIBLE);
    }
    @Test void malformedRequestedPageIsRejectedBeforeAnyProviderRead() {
        assertThatThrownBy(()->service().check(account,"strona")).isInstanceOf(IllegalArgumentException.class).hasMessageContaining("pageId");
        verifyNoInteractions(graph);
    }
    @Test void failedAccountReadCannotBeOverriddenByPageAccess() {
        response("{\"error\":{\"code\":10}}");
        assertThat(service().check(account).status()).isEqualTo(MetaPagePromotionService.Status.UNVERIFIED);
        verify(graph,never()).get(eq("/me/accounts"),anyString(),anyMap(),any(Duration.class));
    }
    @Test void assignedPagePaginationNeverFollowsProviderUrl() {
        response("{\"data\":[]}");
        assigned("{\"data\":[{\"id\":\"100\"}],\"paging\":{\"next\":\"https://evil.invalid\",\"cursors\":{\"after\":\"opaque&cursor\"}}}","{\"data\":[{\"id\":\"999\",\"tasks\":[\"ADVERTISE\"]}]}");
        assertThat(service().check(account).status()).isEqualTo(MetaPagePromotionService.Status.ELIGIBLE);
        verify(graph).get(eq("/me/accounts"),eq("fixture-token"),argThat(q->"opaque&cursor".equals(q.get("after"))),any(Duration.class));
    }
    @Test void fallbackSharesOriginalDeadline() {
        var nano=new AtomicLong();
        when(graph.get(eq("/act_123/promote_pages"),anyString(),anyMap(),any(Duration.class))).thenAnswer(call->{nano.set(Duration.ofSeconds(19).toNanos());return "{\"data\":[]}";});
        when(graph.get(eq("/me/accounts"),anyString(),anyMap(),any(Duration.class))).thenAnswer(call->{
            assertThat(call.<Duration>getArgument(3)).isEqualTo(Duration.ofSeconds(1));
            nano.set(Duration.ofSeconds(21).toNanos());return "{\"data\":[{\"id\":\"999\",\"tasks\":[\"ADVERTISE\"]}]}";
        });
        assertThat(service(limiter,nano::get).check(account).status()).isEqualTo(MetaPagePromotionService.Status.UNVERIFIED);
    }
    @ParameterizedTest @ValueSource(strings={"{}","{\"data\":{}}","{\"data\":[{}]}","{\"data\":[],\"paging\":\"bad\"}","{\"data\":[],\"paging\":{\"next\":true}}","{\"data\":[],\"paging\":{\"next\":\"https://evil.invalid\"}}","{\"error\":{\"code\":100}}","bad-json"})
    void incompleteOrMalformedResponseCannotBeAbsenceOrSuccess(String response) {
        response(response); assertThat(service().check(account).status()).isEqualTo(MetaPagePromotionService.Status.UNVERIFIED);
    }
    @Test void repeatedCursorIsUnverifiedAndNeverLoops() {
        response("{\"data\":[{\"id\":\"100\"}],\"paging\":{\"cursors\":{\"after\":\"same\"}}}");
        assertThat(service().check(account).status()).isEqualTo(MetaPagePromotionService.Status.UNVERIFIED);
        verify(graph,times(2)).get(anyString(),anyString(),anyMap(),any(Duration.class));
    }
    @Test void pageLimitCannotSilentlyBecomeAbsence() {
        var count=new AtomicInteger();
        when(graph.get(anyString(),anyString(),anyMap(),any(Duration.class))).thenAnswer(call->"{\"data\":[{\"id\":\"100\"}],\"paging\":{\"cursors\":{\"after\":\""+count.incrementAndGet()+"\"}}}");
        assertThat(service().check(account).status()).isEqualTo(MetaPagePromotionService.Status.UNVERIFIED);
        assertThat(count.get()).isEqualTo(10);
    }
    @Test void providerErrorDoesNotExposeTokenOrClaimMissingGrant() {
        when(graph.get(anyString(),anyString(),anyMap(),any(Duration.class))).thenThrow(new IllegalStateException("fixture-token private payload"));
        var result=service().check(account); assertThat(result.status()).isEqualTo(MetaPagePromotionService.Status.UNVERIFIED);
        assertThat(result.toString()).doesNotContain("fixture-token","private payload");
        assertThatThrownBy(()->service().requireEligible(account)).isInstanceOf(MetaPagePromotionService.Blocked.class).hasMessageContaining("PAGE_PROMOTION_UNVERIFIED");
    }
    @Test void responseAfterSharedDeadlineIsNotEligible() {
        var nano=new AtomicLong();
        when(graph.get(anyString(),anyString(),anyMap(),any(Duration.class))).thenAnswer(call->{
            assertThat(call.<Duration>getArgument(3)).isLessThanOrEqualTo(Duration.ofSeconds(20));
            nano.set(Duration.ofSeconds(21).toNanos()); return "{\"data\":[{\"id\":\"999\"}]}";
        });
        assertThat(service(limiter,nano::get).check(account).status()).isEqualTo(MetaPagePromotionService.Status.UNVERIFIED);
    }
    @Test void exhaustedLocalRateBudgetDoesNotReachProvider() {
        var rate=new MetaApiRateLimiter(true,1,1,Duration.ofMinutes(30),Clock.systemUTC(),new SimpleMeterRegistry());
        rate.callUnchecked(account,"existing.read",()->"consumed");
        assertThat(service(rate,System::nanoTime).check(account).status()).isEqualTo(MetaPagePromotionService.Status.UNVERIFIED);
        verifyNoInteractions(graph);
    }
    @Test void localPermitWaitUsesTheExistingPacedReadScope() {
        var instant=new AtomicReference<>(Instant.parse("2026-09-11T00:00:00Z"));
        Clock clock=new Clock(){public ZoneId getZone(){return ZoneOffset.UTC;} public Clock withZone(ZoneId z){return this;} public Instant instant(){return instant.get();}};
        var waited=new AtomicInteger();
        var rate=new MetaApiRateLimiter(true,60,1,Duration.ofMinutes(30),clock,new SimpleMeterRegistry()) {
            @Override void waitForPermit(Duration wait){waited.incrementAndGet();instant.updateAndGet(i->i.plus(wait));}
        };
        rate.callUnchecked(account,"existing.read",()->"consumed"); response("{\"data\":[{\"id\":\"999\"}]}");
        assertThat(service(rate,System::nanoTime).check(account).status()).isEqualTo(MetaPagePromotionService.Status.ELIGIBLE);
        assertThat(waited.get()).isEqualTo(1);
    }

    @Test void slowFirstPageAndConcurrentConsumptionCannotSleepPastTheSharedDeadline() {
        var instant=new AtomicReference<>(Instant.parse("2026-09-11T00:00:00Z"));
        var nano=new AtomicLong();
        Clock clock=new Clock(){public ZoneId getZone(){return ZoneOffset.UTC;} public Clock withZone(ZoneId z){return this;} public Instant instant(){return instant.get();}};
        var waited=new AtomicInteger();
        var rate=new MetaApiRateLimiter(true,6,2,Duration.ofMinutes(30),clock,new SimpleMeterRegistry()) {
            @Override void waitForPermit(Duration wait){waited.incrementAndGet();instant.updateAndGet(i->i.plus(wait));nano.addAndGet(wait.toNanos());}
        };
        when(graph.get(anyString(),anyString(),anyMap(),any(Duration.class))).thenAnswer(call->{
            instant.updateAndGet(i->i.plusSeconds(19)); nano.addAndGet(Duration.ofSeconds(19).toNanos());
            rate.callUnchecked(account,"concurrent.read",()->"consumed");
            rate.callUnchecked(account,"concurrent.read",()->"consumed");
            return "{\"data\":[{\"id\":\"100\"}],\"paging\":{\"cursors\":{\"after\":\"second\"}}}";
        });
        assertThat(service(rate,nano::get).check(account).status()).isEqualTo(MetaPagePromotionService.Status.UNVERIFIED);
        assertThat(waited.get()).isZero();
        assertThat(nano.get()).isEqualTo(Duration.ofSeconds(19).toNanos());
        verify(graph).get(anyString(),anyString(),anyMap(),any(Duration.class));
    }

    // W czasie blokady Meta panel nie może pokazywać „Meta nie potwierdziła dostępu do reklam”, gdy Strona
    // ma dostęp. Blokada konta to osobny kod z końcem przerwy, a Strona nie jest wtedy w ogóle odpytywana.
    @Test void accountCooldownIsReportedAsRateLimitWithItsEndAndSkipsProvider() {
        var instant=new AtomicReference<>(Instant.parse("2026-11-06T11:35:00Z"));
        Clock clock=new Clock(){public ZoneId getZone(){return ZoneOffset.UTC;} public Clock withZone(ZoneId z){return this;} public Instant instant(){return instant.get();}};
        var rate=new MetaApiRateLimiter(true,30,10,Duration.ofMinutes(30),clock,new SimpleMeterRegistry());
        assertThatThrownBy(()->rate.callUnchecked(account,"adset.list",()->{throw new RuntimeException("{\"error\":{\"message\":\"User request limit reached\",\"code\":17,\"error_subcode\":2446079}}");}))
                .isInstanceOf(MetaApiRateLimitException.class);
        var result=service(rate,System::nanoTime).check(account,"1000000000000002");
        assertThat(result.status()).isEqualTo(MetaPagePromotionService.Status.UNVERIFIED);
        assertThat(result.code()).isEqualTo("META_RATE_LIMITED");
        assertThat(result.retryAt()).isEqualTo(Instant.parse("2026-11-06T12:05:00Z"));
        assertThat(result.pageId()).isEqualTo("1000000000000002");
        verifyNoInteractions(graph);
    }
    @Test void providerRateLimitDuringTheReadIsReportedAsRateLimit() {
        var rate=new MetaApiRateLimiter(true,30,10,Duration.ofMinutes(30),Clock.systemUTC(),new SimpleMeterRegistry());
        when(graph.get(eq("/act_123/promote_pages"),eq("fixture-token"),anyMap(),any(Duration.class)))
                .thenThrow(new RuntimeException("{\"error\":{\"message\":\"User request limit reached\",\"code\":17,\"error_subcode\":2446079}}"));
        var before=Instant.now();
        var result=service(rate,System::nanoTime).check(account);
        assertThat(result.code()).isEqualTo("META_RATE_LIMITED");
        assertThat(result.retryAt()).isBetween(before.plus(Duration.ofMinutes(29)),Instant.now().plus(Duration.ofMinutes(31)));
        assertThat(rate.blockedUntil(account)).isEqualTo(result.retryAt());
    }
    @Test void ordinaryUnverifiedResultHasNoRetryTime() {
        response("{\"error\":{\"code\":10}}");
        var result=service().check(account);
        assertThat(result.code()).isEqualTo("PAGE_PROMOTION_UNVERIFIED");
        assertThat(result.retryAt()).isNull();
    }
}
