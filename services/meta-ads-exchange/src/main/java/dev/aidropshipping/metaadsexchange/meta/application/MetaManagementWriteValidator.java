package dev.aidropshipping.metaadsexchange.meta.application;

import java.util.Locale;
import java.util.Set;

final class MetaManagementWriteValidator {

    private static final Set<String> WRITE_STATUSES = Set.of("ACTIVE", "PAUSED", "ARCHIVED");

    private MetaManagementWriteValidator() {
    }

    static String status(String value, String fieldName) {
        String status = requireText(value, fieldName).toUpperCase(Locale.ROOT);
        if (!WRITE_STATUSES.contains(status)) {
            throw new IllegalArgumentException(fieldName + " must be one of " + WRITE_STATUSES);
        }
        return status;
    }

    static Long positiveBudget(Long value, String fieldName) {
        if (value == null) {
            return null;
        }
        if (value <= 0) {
            throw new IllegalArgumentException(fieldName + " must be greater than zero");
        }
        return value;
    }

    static void requireAtLeastOneField(boolean hasAnyField, String operationName) {
        if (!hasAnyField) {
            throw new IllegalArgumentException(operationName + " requires at least one field to update");
        }
    }

    static String countryCode(String value) {
        String country = requireText(value, "countryCode").toUpperCase(Locale.ROOT);
        if (!country.matches("[A-Z]{2}")) {
            throw new IllegalArgumentException("countryCode must be an ISO 3166-1 alpha-2 code");
        }
        return country;
    }

    private static String requireText(String value, String fieldName) {
        if (value == null || value.isBlank()) {
            throw new IllegalArgumentException(fieldName + " is required");
        }
        return value.trim();
    }
}
