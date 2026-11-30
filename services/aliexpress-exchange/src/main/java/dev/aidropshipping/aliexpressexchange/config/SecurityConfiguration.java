package dev.aidropshipping.aliexpressexchange.config;

import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.annotation.web.configurers.AbstractHttpConfigurer;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.authentication.UsernamePasswordAuthenticationFilter;
import dev.aidropshipping.aliexpressexchange.api.AliExpressOAuthAuthorizationProperties;

@Configuration
@EnableConfigurationProperties({
        ApiSecurityProperties.class,
        AliExpressOAuthAuthorizationProperties.class
})
class SecurityConfiguration {

    @Bean
    SecurityFilterChain securityFilterChain(HttpSecurity http, ApiSecurityProperties properties) throws Exception {
        http
                .csrf(AbstractHttpConfigurer::disable)
                .httpBasic(AbstractHttpConfigurer::disable)
                .formLogin(AbstractHttpConfigurer::disable)
                .logout(AbstractHttpConfigurer::disable)
                .sessionManagement(session -> session.sessionCreationPolicy(SessionCreationPolicy.STATELESS))
                .authorizeHttpRequests(auth -> auth
                        .requestMatchers(
                                "/actuator/health",
                                "/actuator/health/**",
                                "/actuator/prometheus",
                                "/api/aliexpress/oauth/callback"
                        ).permitAll()
                        .anyRequest().authenticated())
                .addFilterBefore(
                        new ServiceTokenAuthenticationFilter(properties),
                        UsernamePasswordAuthenticationFilter.class
                );

        return http.build();
    }
}
