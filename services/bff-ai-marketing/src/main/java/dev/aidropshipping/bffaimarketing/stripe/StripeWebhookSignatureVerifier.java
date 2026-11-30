package dev.aidropshipping.bffaimarketing.stripe;

import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.HexFormat;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Component;
import org.springframework.util.StringUtils;
import dev.aidropshipping.bffaimarketing.config.StripeWebhookProperties;

@Component
@RequiredArgsConstructor
class StripeWebhookSignatureVerifier {

    private static final String HMAC_SHA256 = "HmacSHA256";

    private final StripeWebhookProperties properties;
    private final Clock clock = Clock.systemUTC();

    void verify(String payload, String signatureHeader) {
        String secret = properties.secret();
        if (!StringUtils.hasText(secret)) {
            throw new StripeWebhookConfigurationException("STRIPE_WEBHOOK_SECRET is not configured");
        }
        if (!StringUtils.hasText(signatureHeader)) {
            throw new StripeWebhookSignatureException("Missing Stripe-Signature header");
        }

        StripeSignature signature = parse(signatureHeader);
        if (signature.timestamp() == null || !StringUtils.hasText(signature.v1())) {
            throw new StripeWebhookSignatureException("Stripe-Signature header is incomplete");
        }
        Duration age = Duration.between(Instant.ofEpochSecond(signature.timestamp()), clock.instant()).abs();
        if (age.compareTo(properties.tolerance()) > 0) {
            throw new StripeWebhookSignatureException("Stripe webhook timestamp is outside tolerance");
        }

        String signedPayload = signature.timestamp() + "." + payload;
        String expected = hmacSha256(secret, signedPayload);
        if (!MessageDigestSupport.constantTimeEquals(expected, signature.v1())) {
            throw new StripeWebhookSignatureException("Stripe webhook signature mismatch");
        }
    }

    private StripeSignature parse(String header) {
        Long timestamp = null;
        String v1 = null;
        for (String part : header.split(",")) {
            String[] pair = part.split("=", 2);
            if (pair.length != 2) {
                continue;
            }
            if ("t".equals(pair[0])) {
                try {
                    timestamp = Long.parseLong(pair[1]);
                } catch (NumberFormatException exception) {
                    throw new StripeWebhookSignatureException("Stripe-Signature timestamp is invalid");
                }
            }
            if ("v1".equals(pair[0]) && v1 == null) {
                v1 = pair[1];
            }
        }
        return new StripeSignature(timestamp, v1);
    }

    private String hmacSha256(String secret, String payload) {
        try {
            Mac mac = Mac.getInstance(HMAC_SHA256);
            mac.init(new SecretKeySpec(secret.getBytes(StandardCharsets.UTF_8), HMAC_SHA256));
            return HexFormat.of().formatHex(mac.doFinal(payload.getBytes(StandardCharsets.UTF_8)));
        } catch (Exception exception) {
            throw new IllegalStateException("Could not verify Stripe webhook signature", exception);
        }
    }

    private record StripeSignature(Long timestamp, String v1) {
    }
}

class StripeWebhookSignatureException extends RuntimeException {

    StripeWebhookSignatureException(String message) {
        super(message);
    }
}

class StripeWebhookConfigurationException extends RuntimeException {

    StripeWebhookConfigurationException(String message) {
        super(message);
    }
}

final class MessageDigestSupport {

    private MessageDigestSupport() {
    }

    static boolean constantTimeEquals(String expected, String actual) {
        if (!StringUtils.hasText(expected) || !StringUtils.hasText(actual)) {
            return false;
        }
        byte[] left = expected.getBytes(StandardCharsets.UTF_8);
        byte[] right = actual.getBytes(StandardCharsets.UTF_8);
        int diff = left.length ^ right.length;
        int max = Math.max(left.length, right.length);
        for (int i = 0; i < max; i++) {
            byte l = i < left.length ? left[i] : 0;
            byte r = i < right.length ? right[i] : 0;
            diff |= l ^ r;
        }
        return diff == 0;
    }
}
