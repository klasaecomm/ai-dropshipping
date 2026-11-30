package dev.aidropshipping.metaadsexchange.config.storage;

import org.springframework.boot.context.properties.ConfigurationProperties;

import java.nio.file.Path;

@ConfigurationProperties(prefix = "app.storage")
public record AppStorageProperties(
        String endpoint,
        String accessKey,
        String secretKey,
        String bucket,
        Path tempDirectory
) {
}
