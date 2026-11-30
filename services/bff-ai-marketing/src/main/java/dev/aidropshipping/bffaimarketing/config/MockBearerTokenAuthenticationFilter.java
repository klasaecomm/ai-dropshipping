package dev.aidropshipping.bffaimarketing.config;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.time.Instant;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import lombok.RequiredArgsConstructor;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationToken;
import org.springframework.web.filter.OncePerRequestFilter;

@RequiredArgsConstructor
class MockBearerTokenAuthenticationFilter extends OncePerRequestFilter {

    private static final String AUTHORIZATION_HEADER = "Authorization";
    private static final String BEARER_PREFIX = "Bearer ";

    private final AppSecurityProperties properties;

    @Override
    protected void doFilterInternal(
            HttpServletRequest request,
            HttpServletResponse response,
            FilterChain filterChain
    ) throws ServletException, IOException {
        AppSecurityProperties.MockToken mockToken = properties.mockToken();
        String authorization = request.getHeader(AUTHORIZATION_HEADER);

        if (mockToken.enabled() && matchesConfiguredToken(mockToken, authorization)) {
            SecurityContextHolder.getContext().setAuthentication(authentication(mockToken));
            filterChain.doFilter(request, response);
            return;
        }

        filterChain.doFilter(request, response);
    }

    private JwtAuthenticationToken authentication(AppSecurityProperties.MockToken mockToken) {
        String userId = hasText(mockToken.userId()) ? mockToken.userId() : "test-user";
        List<String> roles = mockToken.roles().isEmpty()
                ? List.of("META_ADS_ADMIN", "META_ADS_BUYER", "META_ADS_VIEWER", "META_ADS_SYSTEM")
                : mockToken.roles();
        Instant now = Instant.now();
        Map<String, Object> claims = new HashMap<>();
        claims.put("sub", userId);
        claims.put("realm_access", Map.of("roles", roles));

        Jwt jwt = new Jwt(
                mockToken.token(),
                now,
                now.plusSeconds(3600),
                Map.of("alg", "none"),
                claims
        );

        return new JwtAuthenticationToken(
                jwt,
                roles.stream()
                        .map(role -> role.startsWith("ROLE_") ? role : "ROLE_" + role)
                        .map(SimpleGrantedAuthority::new)
                        .toList(),
                userId
        );
    }

    private static boolean matchesConfiguredToken(AppSecurityProperties.MockToken mockToken, String authorization) {
        if (authorization == null || !authorization.startsWith(BEARER_PREFIX)) {
            return false;
        }
        String token = authorization.substring(BEARER_PREFIX.length());
        if (hasText(mockToken.token()) && token.equals(mockToken.token())) {
            return true;
        }
        return mockToken.extraTokens().stream()
                .filter(MockBearerTokenAuthenticationFilter::hasText)
                .anyMatch(token::equals);
    }

    private static boolean hasText(String value) {
        return value != null && !value.isBlank();
    }
}
