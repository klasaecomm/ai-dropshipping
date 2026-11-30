package dev.aidropshipping.metaadsexchange.meta.application;
import com.facebook.ads.sdk.*;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import org.junit.jupiter.api.Test;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAccountEntity;
import java.time.*;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;
class MetaApiPaginationTests{
 final MetaAccountEntity account=MetaAccountEntity.create(MetaAccountEntity.MetaAccountCreation.builder().ownerUserId("owner").name("test").metaAccountId("act_123456").currency("PLN").timezone("Europe/Warsaw").encryptedAccessToken("test").build());
 final MetaApiRateLimiter limiter=new MetaApiRateLimiter(true,1,1,Duration.ofMinutes(30),Clock.fixed(Instant.EPOCH,ZoneOffset.UTC),new SimpleMeterRegistry());
 APINodeList<Campaign> page(String raw){var p=spy(new APINodeList<Campaign>(null,raw,null));p.add(new Campaign("100001",(APIContext)null));return p;}
 @Test void terminalPageDoesNotConsumeAnotherPermit()throws Exception{
  var last=page("{\"data\":[{}]}");limiter.acquire(account,"campaign.list");
  assertThat(MetaApiPagination.collect(last,account,limiter,"campaign.list.page")).hasSize(1);verify(last,never()).nextPage();
 }
 @Test void cursorWithoutNextStillFetchesAndChargesPage()throws Exception{
  var first=page("{\"data\":[{}],\"paging\":{\"cursors\":{\"after\":\"abc\"}}}");var last=page("{\"data\":[{}]}");doReturn(last).when(first).nextPage();
  assertThat(MetaApiPagination.collect(first,account,limiter,"campaign.list.page")).hasSize(2);verify(first).nextPage();verify(last,never()).nextPage();
  assertThatThrownBy(()->limiter.acquire(account,"campaign.list")).isInstanceOf(MetaApiRateLimitException.class);
 }
 @Test void nextWithoutCursorStillFetchesPage()throws Exception{
  var first=page("{\"data\":[{}],\"paging\":{\"next\":\"https://graph.facebook.com/test\"}}");var last=page("{\"data\":[],\"paging\":{\"next\":null,\"cursors\":{\"after\":null}}}");doReturn(last).when(first).nextPage();
  assertThat(MetaApiPagination.collect(first,account,limiter,"campaign.list.page")).hasSize(2);verify(first).nextPage();
 }
 @Test void unknownShapeKeepsSdkFallback()throws Exception{
  var first=page("[]");doReturn(null).when(first).nextPage();assertThat(MetaApiPagination.collect(first,account,limiter,"campaign.list.page")).hasSize(1);verify(first).nextPage();
 }
}
