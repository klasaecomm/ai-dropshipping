package dev.aidropshipping.metaadsexchange.config.security;

import org.springframework.boot.context.properties.ConfigurationProperties;

import java.util.List;

@ConfigurationProperties(prefix = "app.security")
public record AppSecurityProperties(
        boolean enabled,
        String userIdClaim,
        MockToken mockToken
) {

    public AppSecurityProperties {
        userIdClaim = hasText(userIdClaim) ? userIdClaim : "sub";
        mockToken = mockToken != null ? mockToken : new MockToken(false, null, null, List.of());
    }

    public record MockToken(
            boolean enabled,
            String token,
            String userId,
            List<String> roles
    ) {

        public MockToken {
            roles = roles != null ? List.copyOf(roles) : List.of();
        }
    }

    private static boolean hasText(String value) {
        return value != null && !value.isBlank();
    }
}
