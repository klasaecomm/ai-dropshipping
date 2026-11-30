package dev.aidropshipping.metaadsexchange.meta.application;

import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAssetType;
import dev.aidropshipping.metaadsexchange.web.dto.MetaAssetUploadFromStorageRequest;

import java.io.IOException;
import java.io.InputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.util.Locale;
import java.util.Set;
import java.util.regex.Pattern;

final class MetaAssetUploadValidator {

    private static final Set<String> IMAGE_MIME_TYPES = Set.of("image/jpeg", "image/png", "image/gif", "image/webp");
    private static final Set<String> VIDEO_MIME_TYPES = Set.of("video/mp4", "video/quicktime", "video/webm");
    private static final Pattern SHA_256 = Pattern.compile("^(sha256:)?[a-fA-F0-9]{64}$");

    private MetaAssetUploadValidator() {
    }

    static ValidatedAssetUpload validateRequest(MetaAssetUploadFromStorageRequest request, MetaAssetType type) {
        if (request == null) {
            throw new IllegalArgumentException("request is required");
        }
        return new ValidatedAssetUpload(
                storagePath(request.storagePath()),
                requireText(request.originalFilename(), "originalFilename"),
                mimeType(request.mimeType(), type),
                sizeBytes(request.sizeBytes()),
                checksum(request.checksum())
        );
    }

    static void validateDownloadedFile(Path file, ValidatedAssetUpload request) throws IOException {
        long actualSize = Files.size(file);
        if (actualSize != request.sizeBytes()) {
            throw new IllegalArgumentException("Downloaded asset size does not match sizeBytes");
        }
        if (request.checksum() != null) {
            String actualChecksum = sha256(file);
            if (!actualChecksum.equalsIgnoreCase(normalizedSha256(request.checksum()))) {
                throw new IllegalArgumentException("Downloaded asset checksum does not match checksum");
            }
        }
    }

    private static String storagePath(String value) {
        String storagePath = requireText(value, "storagePath");
        if (storagePath.startsWith("/") || storagePath.contains("../") || storagePath.contains("..\\")) {
            throw new IllegalArgumentException("storagePath must be a relative object key");
        }
        return storagePath;
    }

    private static String mimeType(String value, MetaAssetType type) {
        String mimeType = requireText(value, "mimeType").toLowerCase(Locale.ROOT);
        Set<String> allowed = type == MetaAssetType.IMAGE ? IMAGE_MIME_TYPES : VIDEO_MIME_TYPES;
        if (!allowed.contains(mimeType)) {
            throw new IllegalArgumentException("mimeType is not supported for " + type);
        }
        return mimeType;
    }

    private static Long sizeBytes(Long value) {
        if (value == null || value <= 0) {
            throw new IllegalArgumentException("sizeBytes must be greater than zero");
        }
        return value;
    }

    private static String checksum(String value) {
        if (value == null || value.isBlank()) {
            return null;
        }
        String checksum = value.trim();
        if (!SHA_256.matcher(checksum).matches()) {
            throw new IllegalArgumentException("checksum must be a SHA-256 hex value");
        }
        return checksum;
    }

    private static String sha256(Path file) throws IOException {
        try {
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            try (InputStream inputStream = Files.newInputStream(file)) {
                byte[] buffer = new byte[8192];
                int read;
                while ((read = inputStream.read(buffer)) != -1) {
                    digest.update(buffer, 0, read);
                }
            }
            StringBuilder builder = new StringBuilder();
            for (byte b : digest.digest()) {
                builder.append(String.format("%02x", b));
            }
            return builder.toString();
        } catch (IOException exception) {
            throw exception;
        } catch (Exception exception) {
            throw new IllegalStateException("Cannot calculate asset checksum", exception);
        }
    }

    private static String normalizedSha256(String checksum) {
        return checksum.startsWith("sha256:") ? checksum.substring("sha256:".length()) : checksum;
    }

    private static String requireText(String value, String fieldName) {
        if (value == null || value.isBlank()) {
            throw new IllegalArgumentException(fieldName + " is required");
        }
        return value.trim();
    }

    record ValidatedAssetUpload(
            String storagePath,
            String originalFilename,
            String mimeType,
            Long sizeBytes,
            String checksum
    ) {
    }
}
