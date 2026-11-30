package dev.aidropshipping.metaadsexchange.config.security;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletRequestWrapper;
import jakarta.servlet.http.HttpServletResponse;
import lombok.RequiredArgsConstructor;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationToken;
import org.springframework.web.filter.OncePerRequestFilter;

import java.io.IOException;
import java.time.Instant;
import java.util.Collections;
import java.util.Enumeration;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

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

        if (mockToken.enabled()
                && hasText(mockToken.token())
                && authorization != null
                && authorization.equals(BEARER_PREFIX + mockToken.token())) {
            SecurityContextHolder.getContext().setAuthentication(authentication(mockToken));
            filterChain.doFilter(withoutAuthorizationHeader(request), response);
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
        claims.put(properties.userIdClaim(), userId);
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

    private static boolean hasText(String value) {
        return value != null && !value.isBlank();
    }

    private static HttpServletRequest withoutAuthorizationHeader(HttpServletRequest request) {
        return new HttpServletRequestWrapper(request) {
            @Override
            public String getHeader(String name) {
                if (AUTHORIZATION_HEADER.equalsIgnoreCase(name)) {
                    return null;
                }
                return super.getHeader(name);
            }

            @Override
            public Enumeration<String> getHeaders(String name) {
                if (AUTHORIZATION_HEADER.equalsIgnoreCase(name)) {
                    return Collections.emptyEnumeration();
                }
                return super.getHeaders(name);
            }
        };
    }
}
