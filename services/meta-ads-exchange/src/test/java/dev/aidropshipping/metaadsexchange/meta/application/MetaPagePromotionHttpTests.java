package dev.aidropshipping.metaadsexchange.meta.application;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.sun.net.httpserver.HttpServer;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import org.junit.jupiter.api.Test;
import dev.aidropshipping.metaadsexchange.config.meta.*;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAccountEntity;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.time.*;
import java.util.*;
import java.util.concurrent.atomic.AtomicInteger;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;
class MetaPagePromotionHttpTests {
    private MetaApiRateLimiter limiter(){return new MetaApiRateLimiter(false,30,10,Duration.ofMinutes(30),Clock.systemUTC(),new SimpleMeterRegistry());}
    @Test void actualHttpPaginationEncodesCursorKeepsBearerPrivateAndIgnoresForeignNextUrl() throws Exception {
        var count=new AtomicInteger();var paths=new ArrayList<String>();var queries=new ArrayList<String>();var auth=new ArrayList<String>();
        var server=HttpServer.create(new InetSocketAddress("127.0.0.1",0),0);
        server.createContext("/act_123/promote_pages",exchange->{
            paths.add(exchange.getRequestURI().getPath());queries.add(exchange.getRequestURI().getRawQuery());auth.add(exchange.getRequestHeaders().getFirst("Authorization"));
            String body=count.incrementAndGet()==1?"{\"data\":[{\"id\":\"100\"}],\"paging\":{\"next\":\"https://untrusted.invalid/token-theft\",\"cursors\":{\"after\":\"opaque & other=1\"}}}":"{\"data\":[{\"id\":\"999\"}]}";
            var bytes=body.getBytes(StandardCharsets.UTF_8);exchange.sendResponseHeaders(200,bytes.length);exchange.getResponseBody().write(bytes);exchange.close();
        });server.start();
        try {
            var rate=limiter();var graph=new MetaGraphApiClient(new MetaGraphApiProperties("http://127.0.0.1:"+server.getAddress().getPort(),"unused"),new ObjectMapper(),rate);
            var encryption=mock(MetaTokenEncryptionService.class);when(encryption.decrypt("encrypted")).thenReturn("fixture-token");
            var props=new MetaBusinessSdkProperties(null,null,null,null,null,false,false,true,false,null,0);
            var service=new MetaPagePromotionService(graph,encryption,rate,props,new ObjectMapper());
            var account=MetaAccountEntity.create(MetaAccountEntity.MetaAccountCreation.builder().ownerUserId("owner").name("Fixture").metaAccountId("act_123").pageId("999").encryptedAccessToken("encrypted").build());
            assertThat(service.check(account).status()).isEqualTo(MetaPagePromotionService.Status.ELIGIBLE);
            assertThat(paths).containsExactly("/act_123/promote_pages","/act_123/promote_pages");
            assertThat(auth).containsExactly("Bearer fixture-token","Bearer fixture-token");
            assertThat(queries).allMatch(q->!q.contains("fixture-token")&&!q.contains("access_token"));
            Map<String,String> second=new HashMap<>();for(String pair:queries.get(1).split("&")){var kv=pair.split("=",2);second.put(URLDecoder.decode(kv[0],StandardCharsets.UTF_8),URLDecoder.decode(kv[1],StandardCharsets.UTF_8));}
            assertThat(second).containsEntry("after","opaque & other=1").doesNotContainKey("other");
        } finally {server.stop(0);}
    }
    @Test void requestTimeoutIsBoundedByRemainingVerificationBudget() throws Exception {
        var server=HttpServer.create(new InetSocketAddress("127.0.0.1",0),0);
        server.createContext("/slow",exchange->{try {Thread.sleep(400);exchange.sendResponseHeaders(200,2);exchange.getResponseBody().write("{}".getBytes());}catch(Exception ignored){}finally{exchange.close();}});server.start();
        try {
            var graph=new MetaGraphApiClient(new MetaGraphApiProperties("http://127.0.0.1:"+server.getAddress().getPort(),"unused"),new ObjectMapper(),limiter());
            assertThatThrownBy(()->graph.get("/slow","fixture-token",Map.of(),Duration.ofMillis(30))).isInstanceOf(org.springframework.web.client.ResourceAccessException.class);
        } finally {server.stop(0);}
    }
}
