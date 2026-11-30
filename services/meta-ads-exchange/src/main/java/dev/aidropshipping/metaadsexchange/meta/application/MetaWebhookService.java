package dev.aidropshipping.metaadsexchange.meta.application;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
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
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.nio.charset.StandardCharsets;
import java.net.URI;
import java.net.URISyntaxException;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

@Service
@RequiredArgsConstructor
public class MetaWebhookService {

    private static final List<MetaOperationStatus> ACCEPTED_REPLAY_STATUSES = List.of(
            MetaOperationStatus.VERIFIED,
            MetaOperationStatus.RECEIVED,
            MetaOperationStatus.DUPLICATE
    );

    private final MetaGraphApiProperties graphApiProperties;
    private final MetaBusinessSdkProperties businessSdkProperties;
    private final MetaWebhookEventRepository repository;
    private final MetaWebhookSubscriptionRepository subscriptionRepository;
    private final MetaGraphApiClient graphApiClient;
    private final ObjectMapper objectMapper;

    public String verify(String mode, String verifyToken, String challenge) {
        if (!"subscribe".equals(mode)) {
            throw new IllegalArgumentException("Unsupported webhook mode");
        }
        if (!hasText(graphApiProperties.webhookVerifyToken())) {
            throw new IllegalStateException("Meta webhook verify token is not configured");
        }
        if (!graphApiProperties.webhookVerifyToken().equals(verifyToken)) {
            throw new IllegalArgumentException("Invalid webhook verify token");
        }
        return challenge;
    }

    public MetaWebhookEventEntity receive(String payload, String signature) {
        String safePayload = payload == null ? "" : payload;
        ParsedWebhookPayload parsedPayload = parsePayload(payload);
        String payloadSha256 = sha256Hex(safePayload);
        MetaOperationStatus status = parsedPayload.validJson()
                ? signatureStatus(safePayload, signature)
                : MetaOperationStatus.INVALID;
        MetaOperationStatus finalStatus = duplicateStatus(payloadSha256, status);
        MetaWebhookEventEntity event = MetaWebhookEventEntity.received(
                parsedPayload.objectType(),
                safePayload,
                payloadSha256,
                signature,
                finalStatus
        );
        return repository.save(event);
    }

    public List<MetaWebhookSubscriptionEntity> listSubscriptions(String ownerUserId) {
        return subscriptionRepository.findAllByOwnerUserIdOrderByCreatedAtDesc(ownerUserId);
    }

    public MetaWebhookSubscriptionEntity subscribe(String ownerUserId, MetaWebhookSubscriptionRequest request) {
        if (request == null) {
            throw new IllegalArgumentException("request is required");
        }
        String appId = requireText(businessSdkProperties.appId(), "app.meta.app-id");
        String appSecret = requireText(businessSdkProperties.appSecret(), "app.meta.app-secret");
        String objectType = normalizedObject(request.object());
        String callbackUrl = httpsUrl(request.callbackUrl(), "callbackUrl");
        String fieldsCsv = fieldsCsv(request.fields());
        String verifyToken = hasText(request.verifyToken())
                ? request.verifyToken().trim()
                : requireText(graphApiProperties.webhookVerifyToken(), "app.meta.graph.webhook-verify-token");
        boolean includeValues = Boolean.TRUE.equals(request.includeValues());
        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("object", objectType);
        payload.put("callback_url", callbackUrl);
        payload.put("fields", fieldsCsv);
        payload.put("verify_token", verifyToken);
        payload.put("include_values", includeValues);
        MetaWebhookSubscriptionEntity subscription = subscriptionRepository.save(MetaWebhookSubscriptionEntity.pending(
                ownerUserId,
                objectType,
                callbackUrl,
                fieldsCsv,
                includeValues,
                toJson(payload)
        ));
        try {
            String response = graphApiClient.post("/" + appId + "/subscriptions", appId + "|" + appSecret, payload);
            subscription.sent(response);
        } catch (RuntimeException exception) {
            subscription.failed(exception.getMessage());
        }
        return subscriptionRepository.save(subscription);
    }

    private MetaOperationStatus duplicateStatus(String payloadSha256, MetaOperationStatus status) {
        if (status == MetaOperationStatus.INVALID) {
            return status;
        }
        boolean alreadyAccepted = repository.existsByPayloadSha256AndVerificationStatusIn(
                payloadSha256,
                ACCEPTED_REPLAY_STATUSES
        );
        return alreadyAccepted ? MetaOperationStatus.DUPLICATE : status;
    }

    private MetaOperationStatus signatureStatus(String payload, String signature) {
        if (!hasText(businessSdkProperties.appSecret())) {
            return MetaOperationStatus.RECEIVED;
        }
        if (!hasText(signature)) {
            return MetaOperationStatus.INVALID;
        }
        String expected = "sha256=" + hmacSha256(payload, businessSdkProperties.appSecret());
        return constantTimeEquals(expected, signature) ? MetaOperationStatus.VERIFIED : MetaOperationStatus.INVALID;
    }

    private ParsedWebhookPayload parsePayload(String payload) {
        try {
            JsonNode node = objectMapper.readTree(payload);
            JsonNode object = node.get("object");
            return new ParsedWebhookPayload(object != null && !object.isNull() ? object.asText() : "unknown", true);
        } catch (Exception exception) {
            return new ParsedWebhookPayload("invalid_json", false);
        }
    }

    private static String hmacSha256(String payload, String secret) {
        try {
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(secret.getBytes(StandardCharsets.UTF_8), "HmacSHA256"));
            byte[] digest = mac.doFinal(payload.getBytes(StandardCharsets.UTF_8));
            StringBuilder builder = new StringBuilder();
            for (byte b : digest) {
                builder.append(String.format("%02x", b));
            }
            return builder.toString();
        } catch (Exception exception) {
            throw new IllegalStateException("Cannot verify Meta webhook signature", exception);
        }
    }

    private static String sha256Hex(String value) {
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256")
                    .digest(value.getBytes(StandardCharsets.UTF_8));
            StringBuilder builder = new StringBuilder();
            for (byte b : digest) {
                builder.append(String.format("%02x", b));
            }
            return builder.toString();
        } catch (NoSuchAlgorithmException exception) {
            throw new IllegalStateException("Cannot hash Meta webhook payload", exception);
        }
    }

    private static boolean constantTimeEquals(String expected, String actual) {
        return MessageDigestSupport.constantTimeEquals(expected, actual);
    }

    private static boolean hasText(String value) {
        return value != null && !value.isBlank();
    }

    private String toJson(Object value) {
        try {
            return objectMapper.writeValueAsString(value);
        } catch (Exception exception) {
            return "{}";
        }
    }

    private static String normalizedObject(String value) {
        String objectType = requireText(value, "object").trim().toLowerCase(Locale.ROOT);
        if (!objectType.matches("[a-z_]+")) {
            throw new IllegalArgumentException("object must contain only lowercase letters and underscores");
        }
        return objectType;
    }

    private static String fieldsCsv(List<String> fields) {
        if (fields == null || fields.isEmpty()) {
            throw new IllegalArgumentException("fields are required");
        }
        List<String> normalized = fields.stream()
                .filter(MetaWebhookService::hasText)
                .map(field -> field.trim().toLowerCase(Locale.ROOT))
                .distinct()
                .toList();
        if (normalized.isEmpty()) {
            throw new IllegalArgumentException("fields are required");
        }
        normalized.forEach(field -> {
            if (!field.matches("[a-z0-9_]+")) {
                throw new IllegalArgumentException("fields must contain only letters, digits and underscores");
            }
        });
        return String.join(",", normalized);
    }

    private static String httpsUrl(String value, String fieldName) {
        String url = requireText(value, fieldName);
        try {
            URI uri = new URI(url);
            if (!"https".equalsIgnoreCase(uri.getScheme()) || uri.getHost() == null) {
                throw new IllegalArgumentException(fieldName + " must be an absolute https URL");
            }
            return url;
        } catch (URISyntaxException exception) {
            throw new IllegalArgumentException(fieldName + " must be a valid URL", exception);
        }
    }

    private static String requireText(String value, String fieldName) {
        if (!hasText(value)) {
            throw new IllegalArgumentException(fieldName + " is required");
        }
        return value.trim();
    }

    private record ParsedWebhookPayload(String objectType, boolean validJson) {
    }

    private static final class MessageDigestSupport {

        private static boolean constantTimeEquals(String expected, String actual) {
            if (expected == null || actual == null) {
                return false;
            }
            return java.security.MessageDigest.isEqual(
                    expected.getBytes(StandardCharsets.UTF_8),
                    actual.getBytes(StandardCharsets.UTF_8)
            );
        }
    }
}
