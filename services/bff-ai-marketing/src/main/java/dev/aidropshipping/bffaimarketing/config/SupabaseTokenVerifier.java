package dev.aidropshipping.bffaimarketing.config;

import java.util.Optional;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.http.HttpHeaders;
import org.springframework.stereotype.Component;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.RestClientResponseException;
import org.springframework.web.client.RestClientException;

@Component
class SupabaseTokenVerifier {

    @Qualifier("supabaseAuthRestClient")
    private final RestClient restClient;
    private final AppSecurityProperties properties;

    SupabaseTokenVerifier(
            @Qualifier("supabaseAuthRestClient") RestClient restClient,
            AppSecurityProperties properties
    ) {
        this.restClient = restClient;
        this.properties = properties;
    }

    Optional<SupabaseUser> verify(String accessToken) {
        AppSecurityProperties.SupabaseAuth config = properties.supabaseAuth();
        if (!config.enabled()) {
            return Optional.empty();
        }
        if (!hasText(config.url()) || !hasText(config.publishableKey())) {
            throw new SupabaseAuthUnavailableException("Supabase Auth is enabled but not configured");
        }

        try {
            String path = config.url().replaceAll("/+$", "").endsWith("/auth/v1")
                    ? "/user"
                    : "/auth/v1/user";
            SupabaseUser user = restClient.get()
                    .uri(path)
                    .header("apikey", config.publishableKey())
                    .header(HttpHeaders.AUTHORIZATION, "Bearer " + accessToken)
                    .retrieve()
                    .body(SupabaseUser.class);
            return Optional.ofNullable(user).filter(candidate -> hasText(candidate.id()));
        } catch (RestClientResponseException exception) {
            if (exception.getStatusCode().value() == 401 || exception.getStatusCode().value() == 403) {
                return Optional.empty();
            }
            throw new SupabaseAuthUnavailableException("Supabase Auth verification failed", exception);
        } catch (RestClientException exception) {
            throw new SupabaseAuthUnavailableException("Supabase Auth is unavailable", exception);
        }
    }

    private static boolean hasText(String value) {
        return value != null && !value.isBlank();
    }

    record SupabaseUser(String id, String email, String role) {
    }
}

class SupabaseAuthUnavailableException extends RuntimeException {

    SupabaseAuthUnavailableException(String message) {
        super(message);
    }

    SupabaseAuthUnavailableException(String message, Throwable cause) {
        super(message, cause);
    }
}
