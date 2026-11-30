package dev.aidropshipping.bffaimarketing.meta;

import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;

import java.util.Map;
import java.util.UUID;

import static org.hamcrest.Matchers.containsString;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.options;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@SpringBootTest(properties = {
        "app.security.mock-token.enabled=true",
        "app.security.mock-token.token=test-token",
        "app.security.mock-token.user-id=test-user",
        "app.security.mock-token.roles=META_ADS_ADMIN,META_ADS_BUYER,META_ADS_VIEWER,META_ADS_SYSTEM"
})
@AutoConfigureMockMvc
class MetaBffHttpContractTests {

    private static final String AUTHORIZATION = "Bearer test-token";
    private static final UUID ACCOUNT_ID = UUID.fromString("91e764c4-8e2d-49f3-a402-e8e2f21a4867");
    private static final String LOVABLE_ORIGIN = "https://00000000-0000-4000-8000-000000000001.lovableproject.com";

    @Autowired
    private MockMvc mockMvc;

    @MockitoBean
    private MetaAdsExchangeClient client;

    @Test void preparesPageAccessThroughAnExplicitPostAndRejectsInvalidPageIds() throws Exception {
        String page="1000000000000003",path="/api/meta/accounts/"+ACCOUNT_ID+"/page-access?pageId="+page;
        when(client.post(eq(AUTHORIZATION),eq(path),any(),any())).thenReturn(Map.of("status","ELIGIBLE","code","PAGE_PROMOTION_VERIFIED","pageId",page));
        mockMvc.perform(post("/bff/meta/accounts/{account}/page-access",ACCOUNT_ID).param("pageId",page).header(HttpHeaders.AUTHORIZATION,AUTHORIZATION))
                .andExpect(status().isOk()).andExpect(header().string("Cache-Control","no-store"))
                .andExpect(jsonPath("$.status").value("ELIGIBLE")).andExpect(jsonPath("$.pageId").value(page));
        verify(client).post(eq(AUTHORIZATION),eq(path),eq(Map.of()),any());
        mockMvc.perform(post("/bff/meta/accounts/{account}/page-access",ACCOUNT_ID).param("pageId","123&user=other").header(HttpHeaders.AUTHORIZATION,AUTHORIZATION))
                .andExpect(status().isBadRequest());
    }

    @Test
    void rejectsMetaEndpointsWithoutBearerToken() throws Exception {
        mockMvc.perform(get("/bff/meta/accounts"))
                .andExpect(status().isForbidden());
    }

    @Test void forwardsExecutionRecoveryAndExplicitClosureWithinTheSelectedAccount() throws Exception {
        var recommendation=UUID.randomUUID();
        for(String operation:java.util.List.of("recover","close")) {
            String path="/api/meta/accounts/"+ACCOUNT_ID+"/automation/recommendations/"+recommendation+"/execution/"+operation;
            when(client.post(eq(AUTHORIZATION),eq(path),any(),any())).thenReturn(Map.of("status","UNCERTAIN"));
            mockMvc.perform(post("/bff/meta/accounts/{account}/automation/recommendations/{recommendation}/execution/{operation}",ACCOUNT_ID,recommendation,operation)
                    .header(HttpHeaders.AUTHORIZATION,AUTHORIZATION).contentType(MediaType.APPLICATION_JSON)
                    .content(operation.equals("close")?"{\"fingerprint\":\"review\",\"reason\":\"Accept observed state\",\"acceptCurrentState\":true}":"{}"))
                    .andExpect(status().isOk()).andExpect(jsonPath("$.status").value("UNCERTAIN"));
            verify(client).post(eq(AUTHORIZATION),eq(path),eq(operation.equals("close")?Map.of("fingerprint","review","reason","Accept observed state","acceptCurrentState",true):Map.of()),any());
        }
    }

    @Test void forwardsPartialResolutionSelectionAndDecisionInTheOriginalAccount() throws Exception {
        var request=UUID.randomUUID();
        String base="/api/meta/accounts/"+ACCOUNT_ID+"/launch/full/"+request+"/partial-resolution";
        when(client.get(eq(AUTHORIZATION),eq(base),any())).thenReturn(Map.of("decisions",java.util.List.of()));
        mockMvc.perform(get("/bff/meta/accounts/{account}/launch/full/{request}/partial-resolution",ACCOUNT_ID,request).header(HttpHeaders.AUTHORIZATION,AUTHORIZATION))
                .andExpect(status().isOk()).andExpect(header().string("Cache-Control","no-store"));
        for(String action:java.util.List.of("prepare","accept")) {
            when(client.post(eq(AUTHORIZATION),eq(base+"/"+action),any(),any())).thenReturn(Map.of("requestId",request.toString()));
            mockMvc.perform(post("/bff/meta/accounts/{account}/launch/full/{request}/partial-resolution/{action}",ACCOUNT_ID,request,action)
                    .header(HttpHeaders.AUTHORIZATION,AUTHORIZATION).contentType(MediaType.APPLICATION_JSON).content("{\"kind\":\"CLOSE_PARTIAL\"}"))
                    .andExpect(status().isOk()).andExpect(header().string("Cache-Control","no-store"));
            verify(client).post(eq(AUTHORIZATION),eq(base+"/"+action),eq(Map.of("kind","CLOSE_PARTIAL")),any());
        }
    }

    @Test
    void exposesLegalPagesWithoutBearerToken() throws Exception {
        mockMvc.perform(get("/privacy"))
                .andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.CONTENT_TYPE, containsString(MediaType.TEXT_HTML_VALUE)))
                .andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.content()
                        .string(containsString("Privacy Policy")))
                .andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.content()
                        .string(containsString("privacy@example.com")));
        mockMvc.perform(get("/terms"))
                .andExpect(status().isOk())
                .andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.content()
                        .string(containsString("Terms of Service")));
        mockMvc.perform(get("/data-deletion"))
                .andExpect(status().isOk())
                .andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.content()
                        .string(containsString("Data Deletion Instructions")));
    }

    @Test
    void allowsLovablePreflightWithTracingAndSentryHeaders() throws Exception {
        mockMvc.perform(options("/bff/meta/accounts/{accountId}/launch/full/async", ACCOUNT_ID)
                        .header(HttpHeaders.ORIGIN, LOVABLE_ORIGIN)
                        .header(HttpHeaders.ACCESS_CONTROL_REQUEST_METHOD, "POST")
                        .header(
                                HttpHeaders.ACCESS_CONTROL_REQUEST_HEADERS,
                                "authorization,baggage,content-type,sentry-trace"
                        ))
                .andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.ACCESS_CONTROL_ALLOW_ORIGIN, LOVABLE_ORIGIN))
                .andExpect(header().string(HttpHeaders.ACCESS_CONTROL_ALLOW_HEADERS, containsString("sentry-trace")))
                .andExpect(header().string(HttpHeaders.ACCESS_CONTROL_ALLOW_HEADERS, containsString("baggage")));
    }

    @Test
    void createsMetaAccountThroughBffWithoutReturningTokenToFrontend() throws Exception {
        when(client.post(
                eq(AUTHORIZATION),
                eq("/api/meta/accounts"),
                any(),
                any()
        )).thenReturn(Map.of(
                "id", ACCOUNT_ID.toString(),
                "name", "Sandbox Meta Account",
                "metaAccountId", "act_1000000000000011",
                "tokenStatus", "UNKNOWN"));

        mockMvc.perform(post("/bff/meta/accounts")
                        .header(HttpHeaders.AUTHORIZATION, AUTHORIZATION)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "name": "Sandbox Meta Account",
                                  "metaAccountId": "1000000000000011",
                                  "currency": "PLN",
                                  "timezone": "Europe/Warsaw",
                                  "pixelId": "",
                                  "pageId": "100000000000006",
                                  "accessToken": "EAAB-token"
                                }
                                """))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.id").value(ACCOUNT_ID.toString()))
                .andExpect(jsonPath("$.metaAccountId").value("act_1000000000000011"))
                .andExpect(jsonPath("$.accessToken").doesNotExist());

        ArgumentCaptor<Map<String, Object>> payloadCaptor = ArgumentCaptor.captor();
        verify(client).post(
                eq(AUTHORIZATION),
                eq("/api/meta/accounts"),
                payloadCaptor.capture(),
                any());
        org.assertj.core.api.Assertions.assertThat(payloadCaptor.getValue())
                .containsEntry("metaAccountId", "act_1000000000000011")
                .containsEntry("pageId", "100000000000006")
                .containsEntry("currency", "PLN")
                .doesNotContainKey("pixelId");
    }

    @Test
    void discoversMetaWorkspaceThroughBffWithoutReturningTokenToFrontend() throws Exception {
        when(client.post(
                eq(AUTHORIZATION),
                eq("/api/meta/discovery/workspace"),
                any(),
                any()
        )).thenReturn(Map.of(
                "businesses", java.util.List.of(Map.of("id", "biz-1", "name", "Business")),
                "adAccounts", java.util.List.of(Map.of(
                        "id", "act_1000000000000012",
                        "metaAccountId", "act_1000000000000012",
                        "name", "Ad account",
                        "currency", "PLN",
                        "timezoneName", "Europe/Warsaw"
                )),
                "pages", java.util.List.of(Map.of("id", "page-1", "name", "Page")),
                "partialErrors", java.util.List.of()));

        mockMvc.perform(post("/bff/meta/discovery/workspace")
                        .header(HttpHeaders.AUTHORIZATION, AUTHORIZATION)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "accessToken": "EAAB-secret"
                                }
                                """))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.businesses[0].id").value("biz-1"))
                .andExpect(jsonPath("$.adAccounts[0].metaAccountId").value("act_1000000000000012"))
                .andExpect(jsonPath("$.accessToken").doesNotExist());

        ArgumentCaptor<Map<String, Object>> payloadCaptor = ArgumentCaptor.captor();
        verify(client).post(
                eq(AUTHORIZATION),
                eq("/api/meta/discovery/workspace"),
                payloadCaptor.capture(),
                any());
        org.assertj.core.api.Assertions.assertThat(payloadCaptor.getValue())
                .containsEntry("accessToken", "EAAB-secret");
    }

    @Test
    void updatesMetaAccountThroughBffWithoutReturningTokenToFrontend() throws Exception {
        when(client.patch(
                eq(AUTHORIZATION),
                eq("/api/meta/accounts/%s".formatted(ACCOUNT_ID)),
                any(),
                any()
        )).thenReturn(Map.of(
                "id", ACCOUNT_ID.toString(),
                "name", "Prod Meta Account",
                "metaAccountId", "act_1000000000000012",
                "tokenStatus", "UNKNOWN"));

        mockMvc.perform(patch("/bff/meta/accounts/{accountId}", ACCOUNT_ID)
                        .header(HttpHeaders.AUTHORIZATION, AUTHORIZATION)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "name": "Prod Meta Account",
                                  "metaAccountId": "act_ 1000000000000012",
                                  "currency": "PLN",
                                  "timezone": "Europe/Warsaw",
                                  "pageId": "100000000000006",
                                  "accessToken": "EAAB-new-token"
                                }
                                """))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.id").value(ACCOUNT_ID.toString()))
                .andExpect(jsonPath("$.metaAccountId").value("act_1000000000000012"))
                .andExpect(jsonPath("$.accessToken").doesNotExist());

        ArgumentCaptor<Map<String, Object>> payloadCaptor = ArgumentCaptor.captor();
        verify(client).patch(
                eq(AUTHORIZATION),
                eq("/api/meta/accounts/%s".formatted(ACCOUNT_ID)),
                payloadCaptor.capture(),
                any());
        org.assertj.core.api.Assertions.assertThat(payloadCaptor.getValue())
                .containsEntry("metaAccountId", "act_1000000000000012")
                .containsEntry("accessToken", "EAAB-new-token")
                .containsEntry("pageId", "100000000000006");
    }

    @Test
    void rejectsMetaAccountCreationWithoutRequiredFields() throws Exception {
        mockMvc.perform(post("/bff/meta/accounts")
                        .header(HttpHeaders.AUTHORIZATION, AUTHORIZATION)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "name": "",
                                  "metaAccountId": "",
                                  "accessToken": ""
                                }
                """))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.status").value("INVALID_REQUEST"))
                .andExpect(jsonPath("$.message").value("Request validation failed"))
                .andExpect(jsonPath("$.fields.length()").value(3));
    }

    @Test
    void forwardsLaunchValidationErrorBodyFromMetaExchange() throws Exception {
        when(client.post(
                eq(AUTHORIZATION),
                eq("/api/meta/accounts/%s/launch/full/validate".formatted(ACCOUNT_ID)),
                any(),
                any()
        )).thenThrow(new MetaAdsExchangeUpstreamException(
                HttpStatus.NOT_FOUND,
                Map.of("status", "NOT_FOUND", "message", "Meta asset not found: asset-1"),
                new RuntimeException("upstream failed")
        ));

        mockMvc.perform(post("/bff/meta/accounts/{accountId}/launch/full/validate", ACCOUNT_ID)
                        .header(HttpHeaders.AUTHORIZATION, AUTHORIZATION)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "name": "STABILIZATOR - test",
                                  "campaignType": "TEST",
                                  "adSets": [],
                                  "creatives": [],
                                  "ads": []
                                }
                                """))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.status").value("NOT_FOUND"))
                .andExpect(jsonPath("$.message").value("Meta asset not found: asset-1"));
    }
}
