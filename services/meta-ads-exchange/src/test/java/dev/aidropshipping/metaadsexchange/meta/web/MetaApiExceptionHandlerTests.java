package dev.aidropshipping.metaadsexchange.meta.web;

import com.facebook.ads.sdk.APIException;
import jakarta.validation.Validation;
import jakarta.validation.constraints.NotBlank;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import dev.aidropshipping.metaadsexchange.meta.application.MetaAdsCommandPayloadException;
import dev.aidropshipping.metaadsexchange.meta.application.MetaApiRateLimitException;
import dev.aidropshipping.metaadsexchange.meta.application.MetaCampaignLaunchRequestNotFoundException;
import dev.aidropshipping.metaadsexchange.web.dto.MetaErrorResponse;

import java.time.Duration;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

class MetaApiExceptionHandlerTests {

    private final MetaApiExceptionHandler handler = new MetaApiExceptionHandler();

    @Test
    void mapsMissingMetaConfigurationToServiceUnavailable() {
        ResponseEntity<MetaErrorResponse> response = handler.notConfigured();

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.SERVICE_UNAVAILABLE);
        assertThat(response.getBody()).isEqualTo(new MetaErrorResponse(
                "NOT_CONFIGURED",
                "Missing or inactive Meta account configuration"
        ));
    }

    @Test
    void mapsMissingLaunchRequestToNotFound() {
        UUID requestId = UUID.randomUUID();

        ResponseEntity<MetaErrorResponse> response = handler.notFound(
                new MetaCampaignLaunchRequestNotFoundException(requestId)
        );

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);
        assertThat(response.getBody()).isEqualTo(new MetaErrorResponse(
                "NOT_FOUND",
                "Meta campaign launch request not found: " + requestId
        ));
    }

    @Test
    void mapsInvalidMetaCommandPayloadToBadRequest() {
        ResponseEntity<MetaErrorResponse> response = handler.invalidCommandPayload(
                new MetaAdsCommandPayloadException("Meta ads command requires eventId")
        );

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
        assertThat(response.getBody()).isEqualTo(new MetaErrorResponse(
                "INVALID_META_COMMAND_PAYLOAD",
                "Meta ads command requires eventId"
        ));
    }

    @Test
    void mapsMetaRateLimitToTooManyRequestsWithRetryAfter() {
        ResponseEntity<MetaErrorResponse> response = handler.metaRateLimited(
                new MetaApiRateLimitException(
                        UUID.fromString("9a61c623-6283-4b7d-a799-14372e7f0f03"),
                        "campaign.list",
                        Duration.ofSeconds(90),
                        "Meta API rate limit reached"
                )
        );

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.TOO_MANY_REQUESTS);
        assertThat(response.getHeaders().getFirst("Retry-After")).isEqualTo("90");
        assertThat(response.getBody()).isEqualTo(new MetaErrorResponse(
                "META_RATE_LIMITED",
                "Meta API rate limit reached"
        ));
    }

    @Test
    void mapsJakartaValidationConstraintViolationToBadRequest() {
        try (var validatorFactory = Validation.buildDefaultValidatorFactory()) {
            var violations = validatorFactory.getValidator().validate(new ValidationProbe(""));

            ResponseEntity<MetaErrorResponse> response = handler.invalidConstraint(
                    new jakarta.validation.ConstraintViolationException(violations)
            );

            assertThat(response.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
            assertThat(response.getBody())
                    .isNotNull()
                    .returns("INVALID_REQUEST", MetaErrorResponse::status)
                    .satisfies(body -> assertThat(body.message())
                            .startsWith("Request validation failed: name:"));
        }
    }

    @Test
    void mapsMetaApiAccessBlockedToForbiddenWithActionableStatus() {
        ResponseEntity<MetaErrorResponse> response = handler.metaFailed(new APIException("""
                {"error":{"message":"API access blocked.","type":"OAuthException","code":200,"fbtrace_id":"AjpgDMgNb7alVmAlL5L_hcK"}}
                """));

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);
        assertThat(response.getBody()).isEqualTo(new MetaErrorResponse(
                "META_API_ACCESS_BLOCKED",
                "Meta blocked Marketing API access for this app/account/token. Check Marketing API access tier, app mode/review, business access and token permissions."
        ));
    }

    private record ValidationProbe(@NotBlank String name) {
    }
}
