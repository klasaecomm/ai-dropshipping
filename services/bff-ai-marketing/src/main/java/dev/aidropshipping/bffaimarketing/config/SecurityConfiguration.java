package dev.aidropshipping.bffaimarketing.config;

import java.util.Collection;
import java.util.List;
import java.util.Map;
import java.util.stream.Stream;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.convert.converter.Converter;
import org.springframework.security.config.Customizer;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.core.GrantedAuthority;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.server.resource.web.BearerTokenResolver;
import org.springframework.security.oauth2.server.resource.web.DefaultBearerTokenResolver;
import org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationConverter;
import org.springframework.security.oauth2.server.resource.web.authentication.BearerTokenAuthenticationFilter;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.web.cors.CorsConfiguration;
import org.springframework.web.cors.CorsConfigurationSource;
import org.springframework.web.cors.UrlBasedCorsConfigurationSource;

@Configuration
@EnableConfigurationProperties(AppSecurityProperties.class)
class SecurityConfiguration {

    @Bean
    SecurityFilterChain securityFilterChain(
            HttpSecurity http,
            AppSecurityProperties properties,
            SupabaseTokenVerifier supabaseTokenVerifier
    ) throws Exception {
        http
                .cors(cors -> cors.configurationSource(corsConfigurationSource(properties)))
                .csrf(csrf -> csrf.disable())
                .authorizeHttpRequests(auth -> auth
                        .requestMatchers(
                                "/actuator/health/**",
                                "/actuator/info",
                                "/actuator/prometheus",
                                "/internal/prometheus",
                                "/error",
                                "/swagger-ui.html",
                                "/swagger-ui/**",
                                "/v3/api-docs/**",
                                "/bff/stripe/webhook",
                                "/privacy",
                                "/terms",
                                "/data-deletion")
                        .permitAll()
                        .anyRequest()
                        .authenticated());

        if (properties.mockToken().enabled()) {
            http.addFilterBefore(new MockBearerTokenAuthenticationFilter(properties), BearerTokenAuthenticationFilter.class);
        } else {
            http.oauth2ResourceServer(oauth2 -> oauth2
                    .bearerTokenResolver(supabaseAwareBearerTokenResolver())
                    .jwt(Customizer.withDefaults()));
        }
        if (properties.supabaseAuth().enabled()) {
            http.addFilterBefore(
                    new SupabaseBearerTokenAuthenticationFilter(properties, supabaseTokenVerifier),
                    BearerTokenAuthenticationFilter.class);
        }

        return http.build();
    }

    private BearerTokenResolver supabaseAwareBearerTokenResolver() {
        DefaultBearerTokenResolver delegate = new DefaultBearerTokenResolver();
        return request -> {
            var authentication = org.springframework.security.core.context.SecurityContextHolder
                    .getContext()
                    .getAuthentication();
            return authentication != null && authentication.isAuthenticated()
                    ? null
                    : delegate.resolve(request);
        };
    }

    @Bean
    CorsConfigurationSource corsConfigurationSource(AppSecurityProperties properties) {
        AppSecurityProperties.Cors cors = properties.cors();
        CorsConfiguration configuration = new CorsConfiguration();
        configuration.setAllowedOrigins(cors.allowedOrigins());
        configuration.setAllowedOriginPatterns(cors.allowedOriginPatterns());
        configuration.setAllowedMethods(cors.allowedMethods().isEmpty()
                ? List.of("GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS")
                : cors.allowedMethods());
        configuration.setAllowedHeaders(cors.allowedHeaders().isEmpty()
                ? List.of("Authorization", "Content-Type", "Accept", "Origin", "X-Requested-With")
                : cors.allowedHeaders());
        configuration.setExposedHeaders(List.of("Location"));
        configuration.setAllowCredentials(false);
        configuration.setMaxAge(3600L);

        UrlBasedCorsConfigurationSource source = new UrlBasedCorsConfigurationSource();
        source.registerCorsConfiguration("/**", configuration);
        return source;
    }

    @Bean
    JwtAuthenticationConverter jwtAuthenticationConverter() {
        JwtAuthenticationConverter converter = new JwtAuthenticationConverter();
        converter.setJwtGrantedAuthoritiesConverter(new RealmRoleConverter());
        return converter;
    }

    private static final class RealmRoleConverter implements Converter<Jwt, Collection<GrantedAuthority>> {

        @Override
        public Collection<GrantedAuthority> convert(Jwt jwt) {
            Map<String, Object> realmAccess = jwt.getClaimAsMap("realm_access");
            Object roles = realmAccess == null ? List.of() : realmAccess.get("roles");
            if (!(roles instanceof Collection<?> roleNames)) {
                return List.of();
            }
            return roleNames.stream()
                    .filter(String.class::isInstance)
                    .map(String.class::cast)
                    .flatMap(role -> Stream.of(role, "ROLE_" + role))
                    .map(SimpleGrantedAuthority::new)
                    .map(GrantedAuthority.class::cast)
                    .toList();
        }
    }
}
