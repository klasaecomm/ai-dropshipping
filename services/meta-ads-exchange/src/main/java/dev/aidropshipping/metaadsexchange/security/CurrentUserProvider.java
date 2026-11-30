package dev.aidropshipping.metaadsexchange.security;

import lombok.RequiredArgsConstructor;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.stereotype.Component;
import dev.aidropshipping.metaadsexchange.config.security.AppSecurityProperties;

@Component
@RequiredArgsConstructor
public class CurrentUserProvider {

    private static final AuthenticatedUser LOCAL_USER = new AuthenticatedUser("local-user");

    private final AppSecurityProperties properties;

    public AuthenticatedUser currentUser() {
        Authentication authentication = SecurityContextHolder.getContext().getAuthentication();
        if (authentication != null && authentication.getPrincipal() instanceof Jwt jwt) {
            String userId = jwt.getClaimAsString(properties.userIdClaim());
            if (hasText(userId)) {
                return new AuthenticatedUser(userId);
            }
        }

        if (!properties.enabled()) {
            return LOCAL_USER;
        }

        throw new IllegalStateException("Authenticated Keycloak user is missing claim: " + properties.userIdClaim());
    }

    private static boolean hasText(String value) {
        return value != null && !value.isBlank();
    }
}
