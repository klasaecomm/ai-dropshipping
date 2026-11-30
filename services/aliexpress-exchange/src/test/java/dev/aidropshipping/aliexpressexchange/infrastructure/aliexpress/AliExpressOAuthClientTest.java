package dev.aidropshipping.aliexpressexchange.infrastructure.aliexpress;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.hamcrest.Matchers.matchesPattern;
import static org.hamcrest.Matchers.startsWith;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.method;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.queryParam;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.requestTo;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withSuccess;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpMethod;
import org.springframework.http.MediaType;
import org.springframework.test.web.client.MockRestServiceServer;
import org.springframework.web.client.RestClient;
import dev.aidropshipping.aliexpressexchange.domain.model.AliExpressOAuthToken;

class AliExpressOAuthClientTest {

    private final ObjectMapper objectMapper = new ObjectMapper();

    @Test
    void exchangesAuthorizationCodeForAccessToken() {
        RestClient.Builder builder = RestClient.builder();
        MockRestServiceServer server = MockRestServiceServer.bindTo(builder).build();
        AliExpressOAuthClient client = new AliExpressOAuthClient(
                properties("500001", "app-secret"),
                objectMapper,
                builder
        );
        server.expect(requestTo(startsWith("https://api-sg.aliexpress.com/rest/auth/token/create?")))
                .andExpect(method(HttpMethod.GET))
                .andExpect(queryParam("app_key", "500001"))
                .andExpect(queryParam("code", "auth-code-1"))
                .andExpect(queryParam("sign_method", "sha256"))
                .andExpect(queryParam("sign", matchesPattern("[0-9A-F]{64}")))
                .andRespond(withSuccess("""
                        {
                          "access_token": "access-token-1",
                          "refresh_token": "refresh-token-1",
                          "expires_in": 604800,
                          "refresh_expires_in": 2592000,
                          "account": "seller@example.com",
                          "account_platform": "seller_center",
                          "seller_id": "seller-1",
                          "user_id": "user-1"
                        }
                        """, MediaType.APPLICATION_JSON));

        AliExpressOAuthToken token = client.exchangeAuthorizationCode("auth-code-1");

        assertThat(token.accessToken()).isEqualTo("access-token-1");
        assertThat(token.refreshToken()).isEqualTo("refresh-token-1");
        assertThat(token.expiresIn()).isEqualTo(604800);
        assertThat(token.refreshExpiresIn()).isEqualTo(2592000);
        assertThat(token.account()).isEqualTo("seller@example.com");
        server.verify();
    }

    @Test
    void reportsAliExpressOAuthErrors() {
        RestClient.Builder builder = RestClient.builder();
        MockRestServiceServer server = MockRestServiceServer.bindTo(builder).build();
        AliExpressOAuthClient client = new AliExpressOAuthClient(
                properties("500001", "app-secret"),
                objectMapper,
                builder
        );
        server.expect(requestTo(startsWith("https://api-sg.aliexpress.com/rest/auth/token/create?")))
                .andRespond(withSuccess("""
                        {
                          "error_response": {
                            "code": "InvalidCode",
                            "msg": "Authorization code expired",
                            "request_id": "req-1"
                          }
                        }
                        """, MediaType.APPLICATION_JSON));

        assertThatThrownBy(() -> client.exchangeAuthorizationCode("expired-code"))
                .isInstanceOf(AliExpressApiException.class)
                .hasMessage("AliExpress OAuth token request failed: AliExpressApiException").hasNoCause();
        server.verify();
    }

    @Test
    void refreshesAccessTokenWithRefreshToken() {
        RestClient.Builder builder = RestClient.builder();
        MockRestServiceServer server = MockRestServiceServer.bindTo(builder).build();
        AliExpressOAuthClient client = new AliExpressOAuthClient(
                properties("500001", "app-secret"),
                objectMapper,
                builder
        );
        server.expect(requestTo(startsWith("https://api-sg.aliexpress.com/rest/auth/token/refresh?")))
                .andExpect(method(HttpMethod.GET))
                .andExpect(queryParam("app_key", "500001"))
                .andExpect(queryParam("refresh_token", "refresh-token-1"))
                .andExpect(queryParam("sign_method", "sha256"))
                .andExpect(queryParam("sign", matchesPattern("[0-9A-F]{64}")))
                .andRespond(withSuccess("""
                        {
                          "access_token": "access-token-2",
                          "refresh_token": "refresh-token-2",
                          "expires_in": 86400,
                          "refresh_expires_in": 172800
                        }
                        """, MediaType.APPLICATION_JSON));

        AliExpressOAuthToken token = client.refreshAccessToken("refresh-token-1");

        assertThat(token.accessToken()).isEqualTo("access-token-2");
        assertThat(token.refreshToken()).isEqualTo("refresh-token-2");
        server.verify();
    }

    @Test
    void refreshFailureDoesNotExposeProviderBodyOrCredentialUrl() {
        RestClient.Builder builder = RestClient.builder();
        MockRestServiceServer server = MockRestServiceServer.bindTo(builder).build();
        AliExpressOAuthClient client = new AliExpressOAuthClient(properties("500001", "app-secret"), objectMapper, builder);
        server.expect(requestTo(startsWith("https://api-sg.aliexpress.com/rest/auth/token/refresh?")))
                .andRespond(org.springframework.test.web.client.response.MockRestResponseCreators.withStatus(org.springframework.http.HttpStatus.BAD_GATEWAY)
                        .body("PRIVATE_LOCAL_PROVIDER_BODY"));
        assertThatThrownBy(() -> client.refreshAccessToken("PRIVATE_LOCAL_REFRESH_TOKEN"))
                .isInstanceOf(AliExpressApiException.class)
                .hasMessageNotContaining("PRIVATE_LOCAL")
                .hasNoCause();
        server.verify();
    }

    private AliExpressApiProperties properties(String appKey, String appSecret) {
        return new AliExpressApiProperties(
                "https://api-sg.aliexpress.com/sync",
                appKey,
                appSecret,
                "",
                "",
                86400,
                172800,
                "json",
                "2.0",
                "sha256"
        );
    }
}
