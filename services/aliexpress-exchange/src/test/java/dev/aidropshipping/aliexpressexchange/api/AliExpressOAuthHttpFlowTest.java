package dev.aidropshipping.aliexpressexchange.api;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.sun.net.httpserver.HttpServer;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.List;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.HttpHeaders;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import dev.aidropshipping.aliexpressexchange.infrastructure.persistence.JpaAliExpressOAuthTokenRepository;

@SpringBootTest(properties={
        "spring.datasource.url=jdbc:h2:mem:oauth_http_test;MODE=PostgreSQL;DATABASE_TO_LOWER=TRUE;DEFAULT_NULL_ORDERING=HIGH",
        "spring.datasource.driver-class-name=org.h2.Driver","spring.datasource.username=sa","spring.datasource.password=",
        "app.security.service-token=local-service-token","aliexpress.api.app-key=local-key","aliexpress.api.app-secret=local-secret"
})
@AutoConfigureMockMvc
@ExtendWith(OutputCaptureExtension.class)
class AliExpressOAuthHttpFlowTest {
    static final AtomicInteger calls = new AtomicInteger();
    static volatile int responseStatus = 200;
    static volatile String receivedCode;
    static HttpServer provider;
    static {
        try {
            provider = HttpServer.create(new InetSocketAddress("127.0.0.1",0),0);
            provider.createContext("/rest/auth/token/create",exchange -> {
                calls.incrementAndGet();
                receivedCode = java.util.Arrays.stream(exchange.getRequestURI().getRawQuery().split("&"))
                        .filter(part -> part.startsWith("code="))
                        .map(part -> java.net.URLDecoder.decode(part.substring(5), StandardCharsets.UTF_8)).findFirst().orElse(null);
                byte[] response = (responseStatus==200 ? "{\"access_token\":\"PRIVATE_LOCAL_ACCESS_TOKEN\",\"refresh_token\":\"PRIVATE_LOCAL_REFRESH_TOKEN\",\"expires_in\":86400,\"refresh_expires_in\":172800}"
                        : "PRIVATE_LOCAL_PROVIDER_ERROR").getBytes(StandardCharsets.UTF_8);
                exchange.getResponseHeaders().set("Content-Type","application/json"); exchange.sendResponseHeaders(responseStatus,response.length);
                exchange.getResponseBody().write(response); exchange.close();
            });
            provider.start();
        } catch (Exception e) { throw new ExceptionInInitializerError(e); }
    }
    @DynamicPropertySource static void properties(DynamicPropertyRegistry registry) {
        registry.add("aliexpress.api.base-url",()->"http://127.0.0.1:"+provider.getAddress().getPort()+"/sync");
    }
    @Autowired MockMvc mvc;
    @Autowired JdbcTemplate jdbc;
    @Autowired JpaAliExpressOAuthTokenRepository tokens;
    @BeforeEach void reset() { calls.set(0); responseStatus=200; jdbc.update("DELETE FROM aliexpress_oauth_authorizations"); tokens.deleteAll(); }
    @AfterAll static void stop() { provider.stop(0); }

    String issue() throws Exception {
        String body=mvc.perform(get("/api/aliexpress/oauth/authorize").header(HttpHeaders.AUTHORIZATION,"Bearer local-service-token"))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
        String url=new ObjectMapper().readTree(body).get("authorizationUrl").asText();
        return url.substring(url.indexOf("&state=")+7);
    }
    @Test void callbackUsesLocalProviderOnceAndKeepsTokensOutOfResponseAndLogs(CapturedOutput output) throws Exception {
        String state=issue();
        String body=mvc.perform(get("/api/aliexpress/oauth/callback").param("code","PRIVATE_LOCAL_AUTH_CODE").param("state",state))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
        assertThat(calls.get()).isEqualTo(1);
        assertThat(tokens.findById("default").orElseThrow().getAccessToken()).isEqualTo("PRIVATE_LOCAL_ACCESS_TOKEN");
        assertThat(body).contains("ACCOUNT_CONNECTED").doesNotContain("PRIVATE_LOCAL","vaultCommand","accessToken","refreshToken");
        assertThat(output.getAll()).doesNotContain("PRIVATE_LOCAL");
        mvc.perform(get("/api/aliexpress/oauth/callback").param("code","OTHER_CODE").param("state",state)).andExpect(status().isBadRequest());
        assertThat(calls.get()).isEqualTo(1);
    }
    @Test void authorizationCodePreservesReservedCharactersAtTheProvider() throws Exception {
        String code = "PRIVATE_LOCAL+code/with&reserved=value%and space";
        mvc.perform(get("/api/aliexpress/oauth/callback").param("code", code).param("state", issue()))
                .andExpect(status().isOk());
        assertThat(receivedCode).isEqualTo(code);
    }
    @Test void rejectsMissingUnknownAndExpiredStateBeforeProvider() throws Exception {
        mvc.perform(get("/api/aliexpress/oauth/authorize")).andExpect(status().isUnauthorized());
        mvc.perform(get("/api/aliexpress/oauth/callback").param("code","code")).andExpect(status().isBadRequest());
        mvc.perform(get("/api/aliexpress/oauth/callback").param("code","code").param("state","x".repeat(43))).andExpect(status().isBadRequest());
        String state=issue(); jdbc.update("UPDATE aliexpress_oauth_authorizations SET expires_at=?",Timestamp.from(Instant.now().minusSeconds(1)));
        mvc.perform(get("/api/aliexpress/oauth/callback").param("code","code").param("state",state)).andExpect(status().isBadRequest());
        assertThat(calls.get()).isZero(); assertThat(tokens.findById("default")).isEmpty();
    }
    @Test void concurrentCallbacksConsumeStateAtomically() throws Exception {
        String state=issue();
        try(var executor=Executors.newFixedThreadPool(2)) {
            var results=executor.invokeAll(List.of(
                    () -> mvc.perform(get("/api/aliexpress/oauth/callback").param("code","code-a").param("state",state)).andReturn().getResponse().getStatus(),
                    () -> mvc.perform(get("/api/aliexpress/oauth/callback").param("code","code-b").param("state",state)).andReturn().getResponse().getStatus()));
            assertThat(List.of(results.get(0).get(),results.get(1).get())).containsExactlyInAnyOrder(200,400);
        }
        assertThat(calls.get()).isEqualTo(1);
    }
    @Test void providerFailureIsRedactedAndCannotReplayTheConsumedNonce(CapturedOutput output) throws Exception {
        String state=issue(); responseStatus=503;
        String body=mvc.perform(get("/api/aliexpress/oauth/callback").param("code","PRIVATE_LOCAL_AUTH_CODE").param("state",state))
                .andExpect(status().isBadGateway()).andReturn().getResponse().getContentAsString();
        assertThat(body).doesNotContain("PRIVATE_LOCAL"); assertThat(output.getAll()).doesNotContain("PRIVATE_LOCAL");
        mvc.perform(get("/api/aliexpress/oauth/callback").param("code","code").param("state",state)).andExpect(status().isBadRequest());
        assertThat(calls.get()).isEqualTo(1); assertThat(tokens.findById("default")).isEmpty();
    }
}
