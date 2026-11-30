package dev.aidropshipping.metaadsexchange.meta.application;

import java.net.URI;
import java.util.UUID;
import java.util.regex.Pattern;

import dev.aidropshipping.metaadsexchange.meta.domain.MetaCreativeFormat;

final class MetaCreativeRequestValidator {

    private static final String PRODUCT_URL = "{{product.url}}";
    private static final Pattern TRACKING_PARAMETER = Pattern.compile(
            "\\{\\{(?:(?:campaign|adset|ad)\\.(?:id|name)|placement|site_source_name)\\}\\}"
    );
    private static final String CTA_PATTERN = "[A-Z][A-Z0-9_]{1,63}";
    private static final Pattern PAGE_ID = Pattern.compile("[0-9]{5,30}");

    private MetaCreativeRequestValidator() {
    }

    static UUID assetId(UUID value) {
        if (value == null) {
            throw new IllegalArgumentException("assetId is required");
        }
        return value;
    }

    static String name(String value, String fieldName) {
        return requireText(value, fieldName);
    }

    static String landingUrl(String value, String fieldName) {
        return landingUrl(null, value, fieldName);
    }

    static String landingUrl(MetaCreativeFormat format, String value, String fieldName) {
        boolean catalog = format == MetaCreativeFormat.DPA_CATALOG;
        if (catalog && (value == null || value.isBlank())) {
            return value;
        }
        String landingUrl = requireText(value, fieldName);
        String validationUrl = landingUrl;
        if (catalog && (landingUrl.equals(PRODUCT_URL)
                || landingUrl.startsWith(PRODUCT_URL + "?")
                || landingUrl.startsWith(PRODUCT_URL + "#"))) {
            // Only the validation copy gets a concrete URL; Meta receives the original template.
            validationUrl = "https://catalog.invalid/product" + landingUrl.substring(PRODUCT_URL.length());
        }
        // Tracking macros are URL parameter values, never a substitute for the scheme or host.
        int queryStart = validationUrl.indexOf('?');
        int fragmentStart = validationUrl.indexOf('#');
        if (queryStart >= 0 && (fragmentStart < 0 || queryStart < fragmentStart)) {
            int queryEnd = fragmentStart < 0 ? validationUrl.length() : fragmentStart;
            validationUrl = validationUrl.substring(0, queryStart)
                    + TRACKING_PARAMETER.matcher(validationUrl.substring(queryStart, queryEnd)).replaceAll("meta_value")
                    + validationUrl.substring(queryEnd);
        }
        try {
            URI uri = URI.create(validationUrl);
            String scheme = uri.getScheme();
            if (scheme == null || uri.getHost() == null
                    || (!"http".equalsIgnoreCase(scheme) && !"https".equalsIgnoreCase(scheme))) {
                throw new IllegalArgumentException(fieldName + " must be an absolute http or https URL");
            }
            return landingUrl;
        } catch (IllegalArgumentException exception) {
            if (exception.getMessage() != null && exception.getMessage().contains(fieldName)) {
                throw exception;
            }
            throw new IllegalArgumentException(fieldName + " must be a valid absolute URL", exception);
        }
    }

    static String cta(String value, String fieldName) {
        if (value == null || value.isBlank()) {
            return null;
        }
        String cta = value.trim().toUpperCase(java.util.Locale.ROOT);
        if (!cta.matches(CTA_PATTERN)) {
            throw new IllegalArgumentException(fieldName + " must be a Meta call-to-action token");
        }
        return cta;
    }

    /**
     * Opcjonalna Strona na Facebooku reklamy (np. Strona marki produktu zamiast Strony konta).
     * Brak albo pusty tekst = null (Strona konta); inaczej wyłącznie numeryczny identyfikator Strony.
     */
    static String pageId(String value, String fieldName) {
        if (value == null || value.isBlank()) {
            return null;
        }
        String pageId = value.trim();
        if (!PAGE_ID.matcher(pageId).matches()) {
            throw new IllegalArgumentException(fieldName + " musi być numerycznym identyfikatorem Strony na Facebooku (5–30 cyfr).");
        }
        return pageId;
    }

    private static String requireText(String value, String fieldName) {
        if (value == null || value.isBlank()) {
            throw new IllegalArgumentException(fieldName + " is required");
        }
        return value.trim();
    }
}
