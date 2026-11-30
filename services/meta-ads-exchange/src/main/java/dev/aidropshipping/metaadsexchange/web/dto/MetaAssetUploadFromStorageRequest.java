package dev.aidropshipping.metaadsexchange.web.dto;

public record MetaAssetUploadFromStorageRequest(
        String storagePath,
        String originalFilename,
        String mimeType,
        Long sizeBytes,
        String checksum
) {
}
