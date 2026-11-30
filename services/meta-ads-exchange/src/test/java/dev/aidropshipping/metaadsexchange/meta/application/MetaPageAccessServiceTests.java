package dev.aidropshipping.metaadsexchange.meta.application;

import com.fasterxml.jackson.databind.ObjectMapper;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import dev.aidropshipping.metaadsexchange.config.meta.MetaBusinessSdkProperties;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAccountEntity;
import java.time.*;
import java.util.*;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

class MetaPageAccessServiceTests {
    final MetaGraphApiClient graph=mock(MetaGraphApiClient.class);
    final MetaTokenEncryptionService encryption=mock(MetaTokenEncryptionService.class);
    final MetaPagePromotionService promotion=mock(MetaPagePromotionService.class);
    final MetaApiRateLimiter limiter=new MetaApiRateLimiter(false,30,10,Duration.ofMinutes(30),Clock.systemUTC(),new SimpleMeterRegistry());
    final MetaAccountEntity account=MetaAccountEntity.create(MetaAccountEntity.MetaAccountCreation.builder()
            .ownerUserId("owner").name("Account").metaAccountId("act_123").businessId("333").pageId("99999").encryptedAccessToken("encrypted").build());
    final Map<String,String> responses=new HashMap<>();
    MetaPageAccessService service(boolean writes) {
        var props=new MetaBusinessSdkProperties(null,null,null,null,null,false,false,writes,false,null,0);
        return new MetaPageAccessService(graph,encryption,limiter,props,new ObjectMapper(),promotion);
    }
    @BeforeEach void setup() {
        when(encryption.decrypt("encrypted")).thenReturn("fixture-token");
        responses.put("/me","{\"id\":\"111\"}");
        responses.put("/333/system_users","{\"data\":[{\"id\":\"111\",\"role\":\"ADMIN\"}]}");
        responses.put("/333/owned_pages","{\"data\":[{\"id\":\"99999\"}]}");
        responses.put("/me/accounts","{\"data\":[{\"id\":\"99999\",\"tasks\":[\"MANAGE\",\"CREATE_CONTENT\",\"ADVERTISE\",\"ANALYZE\"]}]}");
        when(graph.get(anyString(),eq("fixture-token"),anyMap(),any(Duration.class))).thenAnswer(c->responses.get(c.getArgument(0)));
        when(promotion.check(account,"99999")).thenReturn(new MetaPagePromotionService.Result(MetaPagePromotionService.Status.ELIGIBLE,"act_123","99999","PAGE_PROMOTION_VERIFIED","Ready",Instant.now()));
    }
    @Test void alreadyPreparedPageNeedsNoWrite() {
        assertThat(service(true).ensure(account,"99999").status()).isEqualTo(MetaPagePromotionService.Status.ELIGIBLE);
        verify(graph,never()).post(anyString(),anyString(),anyMap());
    }
    @Test void grantsOnlyItsOwnIdentityAndPreservesExistingTasksThenVerifiesReadback() {
        when(graph.get(eq("/me/accounts"),anyString(),anyMap(),any(Duration.class)))
                .thenReturn("{\"data\":[{\"id\":\"99999\",\"tasks\":[\"MESSAGING\"]}]}",responses.get("/me/accounts"));
        when(graph.post(eq("/99999/assigned_users"),eq("fixture-token"),anyMap())).thenReturn("{\"success\":true}");
        assertThat(service(true).ensure(account,"99999").status()).isEqualTo(MetaPagePromotionService.Status.ELIGIBLE);
        verify(graph).post(eq("/99999/assigned_users"),eq("fixture-token"),argThat(body->"111".equals(body.get("user"))
                && new HashSet<>((Collection<?>)body.get("tasks")).equals(Set.of("MANAGE","CREATE_CONTENT","ADVERTISE","ANALYZE","MESSAGING"))));
        verify(promotion).check(account,"99999");
    }
    @Test void employeeCannotGrantEvenItsOwnAccess() {
        responses.put("/333/system_users","{\"data\":[{\"id\":\"111\",\"role\":\"EMPLOYEE\"}]}");
        assertThat(service(true).ensure(account,"99999").code()).isEqualTo("META_ADMIN_REQUIRED");
        verify(graph,never()).post(anyString(),anyString(),anyMap());
    }
    @Test void externalPageCannotBeGranted() {
        responses.put("/333/owned_pages","{\"data\":[{\"id\":\"88888\"}]}");
        assertThat(service(true).ensure(account,"99999").code()).isEqualTo("PAGE_NOT_IN_BUSINESS");
        verify(graph,never()).post(anyString(),anyString(),anyMap());
    }
    @Test void malformedOwnershipReadCannotCauseAWrite() {
        responses.put("/333/owned_pages","{\"error\":{\"message\":\"fixture-token\"}}");
        var result=service(true).ensure(account,"99999");
        assertThat(result.status()).isEqualTo(MetaPagePromotionService.Status.UNVERIFIED);
        assertThat(result.message()).doesNotContain("fixture-token");
        verify(graph,never()).post(anyString(),anyString(),anyMap());
    }
    @Test void paginationUsesTheSameBusinessEndpointAndAnOpaqueCursor() {
        when(graph.get(eq("/333/owned_pages"),anyString(),anyMap(),any(Duration.class)))
                .thenReturn("{\"data\":[{\"id\":\"88888\"}],\"paging\":{\"next\":\"https://evil.invalid/token\",\"cursors\":{\"after\":\"opaque&value\"}}}",responses.get("/333/owned_pages"));
        assertThat(service(true).ensure(account,"99999").status()).isEqualTo(MetaPagePromotionService.Status.ELIGIBLE);
        verify(graph).get(eq("/333/owned_pages"),eq("fixture-token"),argThat(q->"opaque&value".equals(q.get("after"))),any(Duration.class));
    }
    @Test void unknownWriteOutcomeCannotBecomeEligible() {
        responses.put("/me/accounts","{\"data\":[]}");
        when(graph.post(anyString(),anyString(),anyMap())).thenReturn("{}");
        assertThat(service(true).ensure(account,"99999").status()).isEqualTo(MetaPagePromotionService.Status.UNVERIFIED);
        verifyNoInteractions(promotion);
    }
    @Test void acceptedGrantWithoutReadbackRemainsPending() {
        responses.put("/me/accounts","{\"data\":[]}");
        when(graph.post(anyString(),anyString(),anyMap())).thenReturn("{\"success\":true}");
        assertThat(service(true).ensure(account,"99999").code()).isEqualTo("PAGE_ACCESS_PENDING");
        verifyNoInteractions(promotion);
    }
    @Test void disabledWritesAreRespected() {
        responses.put("/me/accounts","{\"data\":[]}");
        assertThat(service(false).ensure(account,"99999").code()).isEqualTo("META_WRITES_DISABLED");
        verify(graph,never()).post(anyString(),anyString(),anyMap());
    }
    @Test void invalidIdentityIsRejectedBeforeAnyProviderCall() {
        assertThatThrownBy(()->service(true).ensure(account,"99999&external=1")).isInstanceOf(IllegalArgumentException.class);
        verifyNoInteractions(graph);
    }

    @Test void accountCooldownSkipsSetupAndReportsRateLimit() {
        var rate=new MetaApiRateLimiter(true,30,10,Duration.ofMinutes(30),Clock.systemUTC(),new SimpleMeterRegistry());
        assertThatThrownBy(()->rate.callUnchecked(account,"adset.list",()->{throw new RuntimeException("{\"error\":{\"code\":17,\"error_subcode\":2446079}}");}))
                .isInstanceOf(MetaApiRateLimitException.class);
        var props=new MetaBusinessSdkProperties(null,null,null,null,null,false,false,true,false,null,0);
        var result=new MetaPageAccessService(graph,encryption,rate,props,new ObjectMapper(),promotion).ensure(account,"99999");
        assertThat(result.code()).isEqualTo("META_RATE_LIMITED");
        assertThat(result.retryAt()).isEqualTo(rate.blockedUntil(account));
        verifyNoInteractions(graph,promotion);
    }
    @Test void rateLimitDuringSetupIsNotReportedAsSetupFailure() {
        var rate=new MetaApiRateLimiter(true,30,10,Duration.ofMinutes(30),Clock.systemUTC(),new SimpleMeterRegistry());
        when(graph.get(eq("/333/owned_pages"),anyString(),anyMap(),any(Duration.class))).thenThrow(new RuntimeException("{\"error\":{\"code\":17,\"error_subcode\":2446079}}"));
        var props=new MetaBusinessSdkProperties(null,null,null,null,null,false,false,true,false,null,0);
        var result=new MetaPageAccessService(graph,encryption,rate,props,new ObjectMapper(),promotion).ensure(account,"99999");
        assertThat(result.code()).isEqualTo("META_RATE_LIMITED");
        assertThat(result.retryAt()).isNotNull();
        verify(graph,never()).post(anyString(),anyString(),anyMap());
    }
}
