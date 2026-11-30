package dev.aidropshipping.bffaimarketing.config;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import java.util.List;
import java.util.Optional;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpHeaders;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.security.core.context.SecurityContextHolder;

class SupabaseBearerTokenAuthenticationFilterTests {

    @AfterEach
    void clearSecurityContext() {
        SecurityContextHolder.clearContext();
    }

    @Test
    void keepsAuthorizationHeaderForBffControllersAfterSuccessfulVerification() throws Exception {
        AppSecurityProperties properties = new AppSecurityProperties(
                new AppSecurityProperties.MockToken(false, null, List.of(), null, List.of()),
                null,
                new AppSecurityProperties.SupabaseAuth(true, "https://supabase.test", "anon-key")
        );
        SupabaseTokenVerifier verifier = mock(SupabaseTokenVerifier.class);
        when(verifier.verify("user-access-token")).thenReturn(Optional.of(
                new SupabaseTokenVerifier.SupabaseUser("user-1", "user@example.com", "authenticated")
        ));
        SupabaseBearerTokenAuthenticationFilter filter =
                new SupabaseBearerTokenAuthenticationFilter(properties, verifier);
        MockHttpServletRequest request = new MockHttpServletRequest("GET", "/bff/products/product-1/readiness");
        request.addHeader(HttpHeaders.AUTHORIZATION, "Bearer user-access-token");
        MockHttpServletResponse response = new MockHttpServletResponse();
        AtomicReference<String> forwardedAuthorization = new AtomicReference<>();

        filter.doFilter(request, response, (forwardedRequest, ignoredResponse) ->
                forwardedAuthorization.set(((jakarta.servlet.http.HttpServletRequest) forwardedRequest)
                        .getHeader(HttpHeaders.AUTHORIZATION)));

        assertThat(response.getStatus()).isEqualTo(200);
        assertThat(forwardedAuthorization).hasValue("Bearer user-access-token");
        assertThat(SecurityContextHolder.getContext().getAuthentication().getName()).isEqualTo("user@example.com");
    }
}
