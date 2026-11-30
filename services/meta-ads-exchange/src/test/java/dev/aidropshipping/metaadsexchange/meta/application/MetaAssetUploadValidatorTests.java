package dev.aidropshipping.metaadsexchange.meta.application;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAssetType;
import dev.aidropshipping.metaadsexchange.web.dto.MetaAssetUploadFromStorageRequest;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class MetaAssetUploadValidatorTests {

    @TempDir
    Path tempDir;

    @Test
    void validatesAndNormalizesImageUploadRequest() {
        MetaAssetUploadValidator.ValidatedAssetUpload upload = MetaAssetUploadValidator.validateRequest(
                new MetaAssetUploadFromStorageRequest(
                        "uploads/creative.png",
                        " creative.png ",
                        " IMAGE/PNG ",
                        12L,
                        null
                ),
                MetaAssetType.IMAGE
        );

        assertThat(upload.storagePath()).isEqualTo("uploads/creative.png");
        assertThat(upload.originalFilename()).isEqualTo("creative.png");
        assertThat(upload.mimeType()).isEqualTo("image/png");
        assertThat(upload.sizeBytes()).isEqualTo(12L);
        assertThat(upload.checksum()).isNull();
    }

    @Test
    void rejectsUnsupportedMimeTypeForAssetType() {
        assertThatThrownBy(() -> MetaAssetUploadValidator.validateRequest(
                new MetaAssetUploadFromStorageRequest(
                        "uploads/video.mp4",
                        "video.mp4",
                        "video/mp4",
                        12L,
                        null
                ),
                MetaAssetType.IMAGE
        ))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("mimeType is not supported");
    }

    @Test
    void rejectsUnsafeStoragePathsAndInvalidSize() {
        assertThatThrownBy(() -> MetaAssetUploadValidator.validateRequest(
                new MetaAssetUploadFromStorageRequest(
                        "../secret.png",
                        "secret.png",
                        "image/png",
                        12L,
                        null
                ),
                MetaAssetType.IMAGE
        ))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("storagePath must be a relative object key");

        assertThatThrownBy(() -> MetaAssetUploadValidator.validateRequest(
                new MetaAssetUploadFromStorageRequest(
                        "uploads/creative.png",
                        "creative.png",
                        "image/png",
                        0L,
                        null
                ),
                MetaAssetType.IMAGE
        ))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("sizeBytes must be greater than zero");
    }

    @Test
    void validatesDownloadedFileSizeAndChecksum() throws Exception {
        Path file = tempDir.resolve("creative.png");
        Files.writeString(file, "asset-body", StandardCharsets.UTF_8);
        String checksum = "sha256:fdec72a4b900607cbec487d68f4df425cfe640fea2c394d1edb1b6300dbb9459";
        MetaAssetUploadValidator.ValidatedAssetUpload upload = new MetaAssetUploadValidator.ValidatedAssetUpload(
                "uploads/creative.png",
                "creative.png",
                "image/png",
                10L,
                checksum
        );

        MetaAssetUploadValidator.validateDownloadedFile(file, upload);
    }

    @Test
    void rejectsDownloadedFileWhenSizeOrChecksumDoesNotMatch() throws Exception {
        Path file = tempDir.resolve("creative.png");
        Files.writeString(file, "asset-body", StandardCharsets.UTF_8);

        assertThatThrownBy(() -> MetaAssetUploadValidator.validateDownloadedFile(
                file,
                new MetaAssetUploadValidator.ValidatedAssetUpload(
                        "uploads/creative.png",
                        "creative.png",
                        "image/png",
                        11L,
                        null
                )
        ))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("sizeBytes");

        assertThatThrownBy(() -> MetaAssetUploadValidator.validateDownloadedFile(
                file,
                new MetaAssetUploadValidator.ValidatedAssetUpload(
                        "uploads/creative.png",
                        "creative.png",
                        "image/png",
                        10L,
                        "sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
                )
        ))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("checksum");
    }
}
