package dev.aidropshipping.bffaimarketing.config;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.header;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.requestTo;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withSuccess;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withUnauthorizedRequest;

import java.util.List;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.test.web.client.MockRestServiceServer;
import org.springframework.web.client.RestClient;

class SupabaseTokenVerifierTests {

    @Test
    void verifiesAUserTokenAgainstSupabaseAuthWithoutExposingTheServiceRoleKey() {
        RestClient.Builder builder = RestClient.builder().baseUrl("https://supabase.test");
        MockRestServiceServer server = MockRestServiceServer.bindTo(builder).build();
        SupabaseTokenVerifier verifier = new SupabaseTokenVerifier(builder.build(), properties());

        server.expect(requestTo("https://supabase.test/auth/v1/user"))
                .andExpect(header("apikey", "publishable-key"))
                .andExpect(header(HttpHeaders.AUTHORIZATION, "Bearer user-access-token"))
                .andRespond(withSuccess(
                        "{\"id\":\"user-1\",\"email\":\"operator@example.com\",\"role\":\"authenticated\"}",
                        MediaType.APPLICATION_JSON));

        var user = verifier.verify("user-access-token");

        assertThat(user).isPresent();
        assertThat(user.orElseThrow().id()).isEqualTo("user-1");
        assertThat(user.orElseThrow().email()).isEqualTo("operator@example.com");
        server.verify();
    }

    @Test
    void rejectsTokensThatSupabaseAuthDoesNotRecognize() {
        RestClient.Builder builder = RestClient.builder().baseUrl("https://supabase.test");
        MockRestServiceServer server = MockRestServiceServer.bindTo(builder).build();
        SupabaseTokenVerifier verifier = new SupabaseTokenVerifier(builder.build(), properties());
        server.expect(requestTo("https://supabase.test/auth/v1/user"))
                .andRespond(withUnauthorizedRequest());

        assertThat(verifier.verify("invalid-token")).isEmpty();
        server.verify();
    }

    private AppSecurityProperties properties() {
        return new AppSecurityProperties(
                new AppSecurityProperties.MockToken(false, null, List.of(), null, List.of()),
                new AppSecurityProperties.Cors(List.of(), List.of(), List.of(), List.of()),
                new AppSecurityProperties.SupabaseAuth(
                        true,
                        "https://supabase.test",
                        "publishable-key"));
    }
}
