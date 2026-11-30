package dev.aidropshipping.metaadsexchange.meta.application;

import com.facebook.ads.sdk.APIException;
import org.springframework.web.client.RestClientResponseException;

import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

public final class MetaApiErrorClassifier {

    private static final Pattern FBTRACE_PATTERN = Pattern.compile("\"fbtrace_id\"\\s*:\\s*\"([^\"]+)\"");
    private static final Pattern ERROR_CODE_PATTERN = Pattern.compile("\"code\"\\s*:\\s*(\\d+)");
    private static final Pattern ERROR_SUBCODE_PATTERN = Pattern.compile("\"error_subcode\"\\s*:\\s*(\\d+)");

    private MetaApiErrorClassifier() {
    }

    public static MetaApiFailure classify(Throwable exception) {
        String payload = exceptionPayload(exception);
        String normalized = payload != null ? payload.toLowerCase(Locale.ROOT) : "";
        if ("100".equals(extract(ERROR_CODE_PATTERN, payload))
                && "1885499".equals(extract(ERROR_SUBCODE_PATTERN, payload))) {
            return new MetaApiFailure(
                    "META_PAGE_ADVERTISER_PERMISSION_MISSING",
                    "Brak uprawnienia reklamodawcy do strony. Sprawdź dostęp użytkownika tokena do strony użytej w reklamie.",
                    payload,
                    extract(FBTRACE_PATTERN, payload),
                    "100",
                    "1885499"
            );
        }
        if (normalized.contains("api access blocked")) {
            return new MetaApiFailure(
                    "META_API_ACCESS_BLOCKED",
                    "Meta blocked Marketing API access for this app/account/token. Check Marketing API access tier, app mode/review, business access and token permissions.",
                    payload,
                    extract(FBTRACE_PATTERN, payload),
                    extract(ERROR_CODE_PATTERN, payload),
                    extract(ERROR_SUBCODE_PATTERN, payload)
            );
        }
        if (normalized.contains("not grant ads_management or ads_read")
                || normalized.contains("missing permission")
                || normalized.contains("requires business_management permission")
                || normalized.contains("permission")) {
            return new MetaApiFailure(
                    "META_PERMISSION_MISSING",
                    "Meta token or ad account owner is missing required permissions. Reissue the token with ads_read/ads_management and verify ad account access.",
                    payload,
                    extract(FBTRACE_PATTERN, payload),
                    extract(ERROR_CODE_PATTERN, payload),
                    extract(ERROR_SUBCODE_PATTERN, payload)
            );
        }
        if (isRateLimit(payload)) {
            return new MetaApiFailure(
                    "META_RATE_LIMITED",
                    "Meta rate-limited this account/token. Wait before retrying and reduce scheduler/live refresh frequency.",
                    payload,
                    extract(FBTRACE_PATTERN, payload),
                    extract(ERROR_CODE_PATTERN, payload),
                    extract(ERROR_SUBCODE_PATTERN, payload)
            );
        }
        if (normalized.contains("access token is invalid")
                || normalized.contains("app secret")
                || normalized.contains("invalid oauth")
                || normalized.contains("invalid token")) {
            return new MetaApiFailure(
                    "META_TOKEN_INVALID",
                    "Meta rejected the app secret or access token. Reissue the token and update the account credentials.",
                    payload,
                    extract(FBTRACE_PATTERN, payload),
                    extract(ERROR_CODE_PATTERN, payload),
                    extract(ERROR_SUBCODE_PATTERN, payload)
            );
        }
        return new MetaApiFailure(
                "META_API_FAILED",
                "Meta API call failed. Check raw payload and fbtrace_id in logs.",
                payload,
                extract(FBTRACE_PATTERN, payload),
                extract(ERROR_CODE_PATTERN, payload),
                extract(ERROR_SUBCODE_PATTERN, payload)
        );
    }

    public static boolean isRateLimit(String payload) {
        if (payload == null || payload.isBlank()) {
            return false;
        }
        String normalized = payload.toLowerCase(Locale.ROOT).replace(" ", "");
        return normalized.contains("\"code\":17")
                || normalized.contains("\"error_subcode\":2446079")
                || normalized.contains("userrequestlimitreached")
                || normalized.contains("toomanycalls")
                || normalized.contains("zbytwielewywo");
    }

    /** Durable, user-visible diagnosis; never persist provider payloads, URLs or token values here. */
    public static String writeFailureDescription(Throwable exception) {
        MetaApiFailure failure = classify(exception);
        if ("META_PAGE_ADVERTISER_PERMISSION_MISSING".equals(failure.code())) {
            return failure.advice() + " (Meta 100/1885499). Sprawdź zapisane częściowe wyniki przed ponowieniem.";
        }
        String code = boundedCode(failure.metaCode());
        String subcode = boundedCode(failure.metaSubcode());
        String diagnostic = code == null ? "" : " (Meta " + code + (subcode == null ? "" : "/" + subcode) + ")";
        return "Meta nie potwierdziła wyniku operacji" + diagnostic + ". Sprawdź zapisane częściowe wyniki przed ponowieniem.";
    }

    private static String boundedCode(String value) {
        return value != null && value.matches("[0-9]{1,9}") ? value : null;
    }

    public static String exceptionPayload(Throwable exception) {
        if (exception == null) {
            return null;
        }
        if (exception instanceof MetaFullLaunchJournal.UnconfirmedWriteException && exception.getCause() != null)
            return exceptionPayload(exception.getCause());
        if (exception instanceof APIException apiException) {
            String rawResponse = apiException.getRawResponse();
            return rawResponse != null ? rawResponse : apiException.getMessage();
        }
        if (exception instanceof RestClientResponseException restException) {
            String body = restException.getResponseBodyAsString();
            return body != null ? body : restException.getMessage();
        }
        String message = exception.getMessage();
        if ((message == null || message.isBlank()) && exception.getCause() != null) {
            return exceptionPayload(exception.getCause());
        }
        return message;
    }

    private static String extract(Pattern pattern, String payload) {
        if (payload == null || payload.isBlank()) {
            return null;
        }
        Matcher matcher = pattern.matcher(payload);
        return matcher.find() ? matcher.group(1) : null;
    }

    public record MetaApiFailure(
            String code,
            String advice,
            String payload,
            String fbTraceId,
            String metaCode,
            String metaSubcode
    ) {
    }
}
