package dev.aidropshipping.metaadsexchange.meta.application;
import com.facebook.ads.sdk.APIException;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import org.junit.jupiter.api.Test;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAccountEntity;
import java.time.*;
import java.util.concurrent.atomic.AtomicInteger;
import static org.assertj.core.api.Assertions.*;
class MetaQualityReadPacingTests {
 final TestClock clock=new TestClock();
 final MetaAccountEntity account=MetaAccountEntity.create(MetaAccountEntity.MetaAccountCreation.builder().ownerUserId("owner").name("test").metaAccountId("act_123456").currency("PLN").timezone("Europe/Warsaw").encryptedAccessToken("test").build());
 final AtomicInteger waits=new AtomicInteger();
 final MetaApiRateLimiter limiter=new MetaApiRateLimiter(true,30,1,Duration.ofMinutes(30),clock,new SimpleMeterRegistry()) {
  @Override void waitForPermit(Duration wait){waits.incrementAndGet();clock.now=clock.now.plus(wait);}
 };
 void consume(){limiter.acquire(account,"campaign.list");}
 @Test void continuesPagesWithSameLimitAndCleansContext(){
  consume();var calls=new AtomicInteger();
  limiter.withQualityReadPacing(()->{for(int i=0;i<4;i++)limiter.callUnchecked(account,"campaign.list.page",calls::incrementAndGet);return null;});
  assertThat(calls.get()).isEqualTo(4);assertThat(waits.get()).isEqualTo(4);assertThat(clock.now).isEqualTo(Instant.EPOCH.plusSeconds(8));
  assertThatThrownBy(this::consume).isInstanceOf(MetaApiRateLimitException.class);
 }
 @Test void neverWaitsOrDispatchesWritesInsideReadContext(){
  consume();var writes=new AtomicInteger();
  assertThatThrownBy(()->limiter.withQualityReadPacing(()->limiter.callUnchecked(account,"launch.ad.create",writes::incrementAndGet))).isInstanceOf(MetaApiRateLimitException.class);
  assertThat(writes.get()).isZero();assertThat(waits.get()).isZero();
 }
 @Test void keepsProviderCooldownAndDoesNotRetryExecutedCalls(){
  var calls=new AtomicInteger();
  assertThatThrownBy(()->limiter.withQualityReadPacing(()->{
   try{return limiter.call(account,"campaign.list",()->{calls.incrementAndGet();throw new APIException("{\"error\":{\"code\":17,\"message\":\"User request limit reached\"}}");});}
   catch(APIException e){throw new RuntimeException(e);}
  })).isInstanceOf(MetaApiRateLimitException.class);
  assertThatThrownBy(()->limiter.withQualityReadPacing(()->limiter.callUnchecked(account,"campaign.list",calls::incrementAndGet))).isInstanceOf(MetaApiRateLimitException.class);
  assertThat(calls.get()).isEqualTo(1);assertThat(waits.get()).isZero();
 }
 @Test void nestedContextsShareTwentySecondBudget(){
  consume();var calls=new AtomicInteger();
  assertThatThrownBy(()->limiter.withQualityReadPacing(()->{for(int i=0;i<11;i++)limiter.withQualityReadPacing(()->limiter.callUnchecked(account,"ad.account.list.page",calls::incrementAndGet));return null;})).isInstanceOf(MetaApiRateLimitException.class);
  assertThat(calls.get()).isEqualTo(10);assertThat(waits.get()).isEqualTo(10);assertThat(clock.now).isEqualTo(Instant.EPOCH.plusSeconds(20));
  assertThatThrownBy(this::consume).isInstanceOf(MetaApiRateLimitException.class);
 }
 @Test void clearsContextAfterFailure(){
  assertThatThrownBy(()->limiter.withQualityReadPacing(()->{consume();throw new IllegalStateException("source failed");})).isInstanceOf(IllegalStateException.class);
  assertThatThrownBy(this::consume).isInstanceOf(MetaApiRateLimitException.class);assertThat(waits.get()).isZero();
 }
 @Test void interruptionPreservesFlagAndPreventsDispatch(){
  var interrupted=new MetaApiRateLimiter(true,30,1,Duration.ofMinutes(30),clock,new SimpleMeterRegistry()) {
   @Override void waitForPermit(Duration wait)throws InterruptedException{throw new InterruptedException();}
  };
  interrupted.acquire(account,"campaign.list");var calls=new AtomicInteger();
  try{assertThatThrownBy(()->interrupted.withQualityReadPacing(()->interrupted.callUnchecked(account,"campaign.list",calls::incrementAndGet))).isInstanceOf(MetaApiRateLimitException.class);assertThat(Thread.currentThread().isInterrupted()).isTrue();assertThat(calls.get()).isZero();}
  finally{Thread.interrupted();}
 }
 @Test void explicitWriteWaitsForLocalPermitButDispatchesOnlyOnceAndClearsContext() {
  consume();var calls=new AtomicInteger();
  assertThat(limiter.callUncheckedWithLocalWait(account,"campaign.copy",calls::incrementAndGet)).isEqualTo(1);
  assertThat(waits.get()).isEqualTo(1);
  assertThatThrownBy(()->limiter.callUnchecked(account,"campaign.copy",calls::incrementAndGet)).isInstanceOf(MetaApiRateLimitException.class);
  assertThat(calls.get()).isEqualTo(1);
 }
 @Test void explicitWriteNeverRetriesProviderFailureOrWaitsThroughProviderCooldown() {
  var calls=new AtomicInteger();
  assertThatThrownBy(()->limiter.callWithLocalWait(account,"campaign.copy",()->{
   calls.incrementAndGet();throw new APIException("{\"error\":{\"code\":17,\"message\":\"User request limit reached\"}}");
  })).isInstanceOf(MetaApiRateLimitException.class);
  assertThatThrownBy(()->limiter.callUncheckedWithLocalWait(account,"campaign.copy",calls::incrementAndGet)).isInstanceOf(MetaApiRateLimitException.class);
  assertThat(calls.get()).isEqualTo(1);assertThat(waits.get()).isZero();
 }
 @Test void explicitWriteDoesNotGrantPermitToUnrelatedNestedWriteAndRestoresOuterBudget() {
  consume();var nested=new AtomicInteger();
  limiter.withQualityReadPacing(()->limiter.callUncheckedWithLocalWait(account,"campaign.copy",()->{
   assertThatThrownBy(()->limiter.callUnchecked(account,"adset.update",nested::incrementAndGet)).isInstanceOf(MetaApiRateLimitException.class);
   return "copy";
  }));
  assertThat(nested.get()).isZero();assertThat(waits.get()).isEqualTo(1);
  assertThatThrownBy(this::consume).isInstanceOf(MetaApiRateLimitException.class);
 }
 static class TestClock extends Clock{
  Instant now=Instant.EPOCH;
  @Override public ZoneId getZone(){return ZoneOffset.UTC;}
  @Override public Clock withZone(ZoneId zone){return this;}
  @Override public Instant instant(){return now;}
 }
}
