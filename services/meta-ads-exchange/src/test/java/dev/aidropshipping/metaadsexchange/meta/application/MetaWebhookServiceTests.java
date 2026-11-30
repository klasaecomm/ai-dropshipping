package dev.aidropshipping.metaadsexchange.meta.application;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import dev.aidropshipping.metaadsexchange.config.meta.MetaBusinessSdkProperties;
import dev.aidropshipping.metaadsexchange.config.meta.MetaGraphApiProperties;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaOperationStatus;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaWebhookEventEntity;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaWebhookEventRepository;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaWebhookSubscriptionEntity;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaWebhookSubscriptionRepository;
import dev.aidropshipping.metaadsexchange.web.dto.MetaWebhookSubscriptionRequest;

import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import java.nio.charset.StandardCharsets;

import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyCollection;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

class MetaWebhookServiceTests {

    private final MetaWebhookEventRepository repository = mock(MetaWebhookEventRepository.class);
    private final MetaWebhookSubscriptionRepository subscriptionRepository = mock(MetaWebhookSubscriptionRepository.class);
    private final MetaGraphApiClient graphApiClient = mock(MetaGraphApiClient.class);
    private final MetaWebhookService service = new MetaWebhookService(
            new MetaGraphApiProperties("https://graph.facebook.com", "verify-me"),
            new MetaBusinessSdkProperties("app-secret", "app-id", null, null, null, false, false, false, true, "MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=", 0),
            repository,
            subscriptionRepository,
            graphApiClient,
            new ObjectMapper()
    );

    @Test
    void verifiesMetaWebhookChallengeWithConfiguredVerifyToken() {
        assertThat(service.verify("subscribe", "verify-me", "challenge-123"))
                .isEqualTo("challenge-123");
    }

    @Test
    void rejectsInvalidVerifyToken() {
        assertThatThrownBy(() -> service.verify("subscribe", "bad", "challenge-123"))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("Invalid webhook verify token");
    }

    @Test
    void storesWebhookPayloadAsVerifiedWhenSignatureMatchesAppSecret() throws Exception {
        String payload = "{\"object\":\"page\",\"entry\":[]}";
        String signature = "sha256=" + hmacSha256(payload, "app-secret");
        when(repository.save(any(MetaWebhookEventEntity.class))).thenAnswer(invocation -> invocation.getArgument(0));

        MetaWebhookEventEntity event = service.receive(payload, signature);

        assertThat(event.getObjectType()).isEqualTo("page");
        assertThat(event.getVerificationStatus()).isEqualTo(MetaOperationStatus.VERIFIED);
        assertThat(event.getPayloadSha256()).hasSize(64);
    }

    @Test
    void marksRepeatedVerifiedPayloadAsDuplicate() throws Exception {
        String payload = "{\"object\":\"page\",\"entry\":[]}";
        String signature = "sha256=" + hmacSha256(payload, "app-secret");
        when(repository.existsByPayloadSha256AndVerificationStatusIn(anyString(), anyCollection()))
                .thenReturn(false, true);
        when(repository.save(any(MetaWebhookEventEntity.class))).thenAnswer(invocation -> invocation.getArgument(0));

        MetaWebhookEventEntity first = service.receive(payload, signature);
        MetaWebhookEventEntity second = service.receive(payload, signature);

        assertThat(first.getVerificationStatus()).isEqualTo(MetaOperationStatus.VERIFIED);
        assertThat(second.getVerificationStatus()).isEqualTo(MetaOperationStatus.DUPLICATE);
        assertThat(second.getPayloadSha256()).isEqualTo(first.getPayloadSha256());
    }

    @Test
    void marksWebhookPayloadInvalidWhenSignatureDoesNotMatch() {
        when(repository.save(any(MetaWebhookEventEntity.class))).thenAnswer(invocation -> invocation.getArgument(0));

        MetaWebhookEventEntity event = service.receive("{\"object\":\"page\"}", "sha256=bad");

        assertThat(event.getVerificationStatus()).isEqualTo(MetaOperationStatus.INVALID);
    }

    @Test
    void doesNotMarkRepeatedInvalidSignatureAsDuplicate() {
        when(repository.save(any(MetaWebhookEventEntity.class))).thenAnswer(invocation -> invocation.getArgument(0));

        MetaWebhookEventEntity first = service.receive("{\"object\":\"page\"}", "sha256=bad");
        MetaWebhookEventEntity second = service.receive("{\"object\":\"page\"}", "sha256=bad");

        assertThat(first.getVerificationStatus()).isEqualTo(MetaOperationStatus.INVALID);
        assertThat(second.getVerificationStatus()).isEqualTo(MetaOperationStatus.INVALID);
    }

    @Test
    void marksWebhookPayloadInvalidWhenJsonCannotBeParsedEvenIfSignatureMatches() throws Exception {
        String payload = "{\"object\":\"page\"";
        String signature = "sha256=" + hmacSha256(payload, "app-secret");
        when(repository.save(any(MetaWebhookEventEntity.class))).thenAnswer(invocation -> invocation.getArgument(0));

        MetaWebhookEventEntity event = service.receive(payload, signature);

        assertThat(event.getObjectType()).isEqualTo("invalid_json");
        assertThat(event.getVerificationStatus()).isEqualTo(MetaOperationStatus.INVALID);
    }

    @Test
    void marksWebhookPayloadInvalidWhenAppSecretIsConfiguredButSignatureIsMissing() {
        when(repository.save(any(MetaWebhookEventEntity.class))).thenAnswer(invocation -> invocation.getArgument(0));

        MetaWebhookEventEntity event = service.receive("{\"object\":\"page\"}", null);

        assertThat(event.getVerificationStatus()).isEqualTo(MetaOperationStatus.INVALID);
    }

    @Test
    void storesWebhookPayloadAsReceivedWhenAppSecretIsNotConfigured() {
        MetaWebhookService serviceWithoutAppSecret = new MetaWebhookService(
                new MetaGraphApiProperties("https://graph.facebook.com", "verify-me"),
                new MetaBusinessSdkProperties(null, "app-id", null, null, null, false, false, false, true, "MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=", 0),
                repository,
                subscriptionRepository,
                graphApiClient,
                new ObjectMapper()
        );
        when(repository.save(any(MetaWebhookEventEntity.class))).thenAnswer(invocation -> invocation.getArgument(0));

        MetaWebhookEventEntity event = serviceWithoutAppSecret.receive("{\"object\":\"page\"}", null);

        assertThat(event.getVerificationStatus()).isEqualTo(MetaOperationStatus.RECEIVED);
    }

    @Test
    void marksRepeatedReceivedPayloadAsDuplicateWhenAppSecretIsNotConfigured() {
        MetaWebhookService serviceWithoutAppSecret = new MetaWebhookService(
                new MetaGraphApiProperties("https://graph.facebook.com", "verify-me"),
                new MetaBusinessSdkProperties(null, "app-id", null, null, null, false, false, false, true, "MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=", 0),
                repository,
                subscriptionRepository,
                graphApiClient,
                new ObjectMapper()
        );
        when(repository.existsByPayloadSha256AndVerificationStatusIn(anyString(), anyCollection()))
                .thenReturn(false, true);
        when(repository.save(any(MetaWebhookEventEntity.class))).thenAnswer(invocation -> invocation.getArgument(0));

        MetaWebhookEventEntity first = serviceWithoutAppSecret.receive("{\"object\":\"page\"}", null);
        MetaWebhookEventEntity second = serviceWithoutAppSecret.receive("{\"object\":\"page\"}", null);

        assertThat(first.getVerificationStatus()).isEqualTo(MetaOperationStatus.RECEIVED);
        assertThat(second.getVerificationStatus()).isEqualTo(MetaOperationStatus.DUPLICATE);
    }

    @Test
    void marksWebhookPayloadInvalidWhenAppSecretIsNotConfiguredButJsonCannotBeParsed() {
        MetaWebhookService serviceWithoutAppSecret = new MetaWebhookService(
                new MetaGraphApiProperties("https://graph.facebook.com", "verify-me"),
                new MetaBusinessSdkProperties(null, "app-id", null, null, null, false, false, false, true, "MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=", 0),
                repository,
                subscriptionRepository,
                graphApiClient,
                new ObjectMapper()
        );
        when(repository.save(any(MetaWebhookEventEntity.class))).thenAnswer(invocation -> invocation.getArgument(0));

        MetaWebhookEventEntity event = serviceWithoutAppSecret.receive("{\"object\":\"page\"", null);

        assertThat(event.getObjectType()).isEqualTo("invalid_json");
        assertThat(event.getVerificationStatus()).isEqualTo(MetaOperationStatus.INVALID);
    }

    @Test
    void subscribesAppWebhookThroughMetaAppSubscriptionsEdge() {
        when(subscriptionRepository.save(any(MetaWebhookSubscriptionEntity.class)))
                .thenAnswer(invocation -> invocation.getArgument(0));
        when(graphApiClient.post(any(), any(), any())).thenReturn("{\"success\":true}");

        MetaWebhookSubscriptionEntity subscription = service.subscribe("user-1", new MetaWebhookSubscriptionRequest(
                "page",
                "https://example.com/api/meta/webhooks",
                List.of("feed", "messages", "feed"),
                null,
                true
        ));

        org.mockito.ArgumentCaptor<Map<String, Object>> payload = org.mockito.ArgumentCaptor.captor();
        verify(graphApiClient).post(eq("/app-id/subscriptions"), eq("app-id|app-secret"), payload.capture());
        assertThat(payload.getValue())
                .containsEntry("object", "page")
                .containsEntry("callback_url", "https://example.com/api/meta/webhooks")
                .containsEntry("fields", "feed,messages")
                .containsEntry("verify_token", "verify-me")
                .containsEntry("include_values", true);
        assertThat(subscription.getStatus()).isEqualTo(MetaOperationStatus.SENT);
        assertThat(subscription.getOwnerUserId()).isEqualTo("user-1");
    }

    private static String hmacSha256(String payload, String secret) throws Exception {
        Mac mac = Mac.getInstance("HmacSHA256");
        mac.init(new SecretKeySpec(secret.getBytes(StandardCharsets.UTF_8), "HmacSHA256"));
        byte[] digest = mac.doFinal(payload.getBytes(StandardCharsets.UTF_8));
        StringBuilder builder = new StringBuilder();
        for (byte b : digest) {
            builder.append(String.format("%02x", b));
        }
        return builder.toString();
    }
}
