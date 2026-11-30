package dev.aidropshipping.metaadsexchange.meta.application;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.List;
import java.util.Locale;
import java.util.Set;

final class MetaUserDataHasher {

    private static final Set<String> SUPPORTED_AUDIENCE_SCHEMA_FIELDS = Set.of(
            "EMAIL",
            "EMAIL_SHA256",
            "PHONE",
            "PHONE_SHA256",
            "EXTERN_ID",
            "EXTERN_ID_SHA256",
            "FN",
            "LN",
            "FI",
            "GEN",
            "CT",
            "ST",
            "COUNTRY",
            "DOBY",
            "DOBM",
            "DOBD",
            "DOB",
            "ZIP",
            "MADID"
    );

    private MetaUserDataHasher() {
    }

    static String email(String value) {
        return hash(normalizeLower(value));
    }

    static String phone(String value) {
        return hash(onlyDigits(value));
    }

    static String externalId(String value) {
        return hash(normalizeTrim(value));
    }

    static List<List<String>> audienceRows(List<String> schema, List<List<String>> data) {
        return data.stream()
                .map(row -> audienceRow(schema, row))
                .toList();
    }

    private static List<String> audienceRow(List<String> schema, List<String> row) {
        if (row == null || row.size() != schema.size()) {
            throw new IllegalArgumentException("data row size must match schema size");
        }
        return java.util.stream.IntStream.range(0, schema.size())
                .mapToObj(index -> audienceValue(schema.get(index), row.get(index)))
                .toList();
    }

    private static String audienceValue(String schemaField, String value) {
        String field = normalizeAudienceSchemaField(schemaField);
        return switch (field) {
            case "EMAIL" -> hash(normalizeLower(value));
            case "EMAIL_SHA256" -> prehashedOrHash(value, MetaUserDataHasher::normalizeLower);
            case "PHONE" -> hash(onlyDigits(value));
            case "PHONE_SHA256" -> prehashedOrHash(value, MetaUserDataHasher::onlyDigits);
            case "EXTERN_ID" -> hash(normalizeTrim(value));
            case "EXTERN_ID_SHA256" -> prehashedOrHash(value, MetaUserDataHasher::normalizeTrim);
            case "FN", "LN", "FI", "GEN", "CT", "ST", "COUNTRY" -> hash(normalizeLowerLetters(value));
            case "DOBY", "DOBM", "DOBD", "DOB", "ZIP" -> hash(onlyLettersAndDigits(value));
            case "MADID" -> normalizeTrim(value);
            default -> throw new IllegalArgumentException("Unsupported Meta audience schema field: " + field);
        };
    }

    private static String hash(String normalized) {
        if (!hasText(normalized)) {
            return "";
        }
        if (normalized.matches("[a-f0-9]{64}")) {
            return normalized;
        }
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256").digest(normalized.getBytes(StandardCharsets.UTF_8));
            StringBuilder builder = new StringBuilder();
            for (byte b : digest) {
                builder.append(String.format("%02x", b));
            }
            return builder.toString();
        } catch (Exception exception) {
            throw new IllegalStateException("Cannot hash Meta user data", exception);
        }
    }

    private static String prehashedOrHash(String value, java.util.function.Function<String, String> rawNormalizer) {
        String normalizedHash = normalizeTrim(value).toLowerCase(Locale.ROOT);
        if (normalizedHash.matches("[a-f0-9]{64}")) {
            return normalizedHash;
        }
        return hash(rawNormalizer.apply(value));
    }

    static String normalizeAudienceSchemaField(String value) {
        String field = normalizeTrim(value).toUpperCase(Locale.ROOT);
        if (!SUPPORTED_AUDIENCE_SCHEMA_FIELDS.contains(field)) {
            throw new IllegalArgumentException("Unsupported Meta audience schema field: " + field);
        }
        return field;
    }

    private static String normalizeLower(String value) {
        return normalizeTrim(value).toLowerCase(Locale.ROOT);
    }

    private static String normalizeTrim(String value) {
        return value != null ? value.trim() : "";
    }

    private static String normalizeLowerLetters(String value) {
        return normalizeLower(value).replaceAll("[^a-z]", "");
    }

    private static String onlyDigits(String value) {
        return normalizeTrim(value).replaceAll("\\D", "");
    }

    private static String onlyLettersAndDigits(String value) {
        return normalizeLower(value).replaceAll("[^a-z0-9]", "");
    }

    private static boolean hasText(String value) {
        return value != null && !value.isBlank();
    }
}
