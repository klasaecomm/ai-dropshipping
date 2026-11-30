package dev.aidropshipping.bffaimarketing.config;

import java.util.List;
import org.springframework.boot.context.properties.ConfigurationProperties;

@ConfigurationProperties(prefix = "app.security")
public record AppSecurityProperties(
        MockToken mockToken,
        Cors cors,
        SupabaseAuth supabaseAuth
) {

    public AppSecurityProperties {
        mockToken = mockToken != null ? mockToken : new MockToken(false, null, List.of(), null, List.of());
        cors = cors != null ? cors : new Cors(List.of(), List.of(), List.of(), List.of());
        supabaseAuth = supabaseAuth != null ? supabaseAuth : new SupabaseAuth(false, null, null);
    }

    public record SupabaseAuth(boolean enabled, String url, String publishableKey) {
    }

    public record MockToken(
            boolean enabled,
            String token,
            List<String> extraTokens,
            String userId,
            List<String> roles
    ) {

        public MockToken {
            extraTokens = extraTokens != null ? List.copyOf(extraTokens) : List.of();
            roles = roles != null ? List.copyOf(roles) : List.of();
        }
    }

    public record Cors(
            List<String> allowedOrigins,
            List<String> allowedOriginPatterns,
            List<String> allowedMethods,
            List<String> allowedHeaders
    ) {

        public Cors {
            allowedOrigins = allowedOrigins != null ? List.copyOf(allowedOrigins) : List.of();
            allowedOriginPatterns = allowedOriginPatterns != null ? List.copyOf(allowedOriginPatterns) : List.of();
            allowedMethods = allowedMethods != null ? List.copyOf(allowedMethods) : List.of();
            allowedHeaders = allowedHeaders != null ? List.copyOf(allowedHeaders) : List.of();
        }
    }
}
