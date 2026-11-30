package dev.aidropshipping.bffaimarketing.config;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationToken;
import org.springframework.web.filter.OncePerRequestFilter;

@RequiredArgsConstructor
class SupabaseBearerTokenAuthenticationFilter extends OncePerRequestFilter {

    private static final String BEARER_PREFIX = "Bearer ";
    private static final List<String> INTERNAL_ROLES = List.of(
            "META_ADS_ADMIN",
            "META_ADS_BUYER",
            "META_ADS_VIEWER",
            "META_ADS_SYSTEM");

    private final AppSecurityProperties properties;
    private final SupabaseTokenVerifier verifier;

    @Override
    protected void doFilterInternal(
            HttpServletRequest request,
            HttpServletResponse response,
            FilterChain filterChain
    ) throws ServletException, IOException {
        String authorization = request.getHeader(HttpHeaders.AUTHORIZATION);
        if (authorization == null || !authorization.startsWith(BEARER_PREFIX)) {
            filterChain.doFilter(request, response);
            return;
        }

        String token = authorization.substring(BEARER_PREFIX.length()).trim();
        if (token.isEmpty() || isConfiguredServiceToken(token)) {
            filterChain.doFilter(request, response);
            return;
        }

        try {
            var user = verifier.verify(token);
            if (user.isEmpty()) {
                filterChain.doFilter(request, response);
                return;
            }
            SecurityContextHolder.getContext().setAuthentication(authentication(token, user.orElseThrow()));
            filterChain.doFilter(request, response);
        } catch (SupabaseAuthUnavailableException exception) {
            response.setStatus(HttpServletResponse.SC_SERVICE_UNAVAILABLE);
            response.setContentType(MediaType.APPLICATION_JSON_VALUE);
            response.getWriter().write("{\"status\":\"SUPABASE_AUTH_UNAVAILABLE\",\"message\":\"Authentication service is unavailable\"}");
        }
    }

    private boolean isConfiguredServiceToken(String token) {
        AppSecurityProperties.MockToken serviceTokens = properties.mockToken();
        if (serviceTokens.token() != null && token.equals(serviceTokens.token())) {
            return true;
        }
        return serviceTokens.extraTokens().stream().anyMatch(token::equals);
    }

    private JwtAuthenticationToken authentication(String token, SupabaseTokenVerifier.SupabaseUser user) {
        Instant now = Instant.now();
        Map<String, Object> claims = Map.of(
                "sub", user.id(),
                "email", user.email() == null ? "" : user.email(),
                "provider", "supabase",
                "realm_access", Map.of("roles", INTERNAL_ROLES));
        Jwt jwt = new Jwt(token, now, now.plusSeconds(60), Map.of("alg", "verified-by-supabase-auth"), claims);
        return new JwtAuthenticationToken(
                jwt,
                INTERNAL_ROLES.stream().map(role -> new SimpleGrantedAuthority("ROLE_" + role)).toList(),
                user.email() == null || user.email().isBlank() ? user.id() : user.email());
    }

}
