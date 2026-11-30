package dev.aidropshipping.metaadsexchange.meta.application;

import org.junit.jupiter.api.Test;
import dev.aidropshipping.metaadsexchange.config.meta.MetaBusinessSdkProperties;

import static org.assertj.core.api.Assertions.assertThat;

class MetaTokenEncryptionServiceTests {

    private final MetaTokenEncryptionService encryptionService = new MetaTokenEncryptionService(
            new MetaBusinessSdkProperties(
                    "",
                    "",
                    "v25.0",
                    "https://graph.facebook.com",
                    "https://graph-video.facebook.com",
                    false,
                    false,
                    false,
                    false,
                    "MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=",
                    300000
            )
    );

    @Test
    void encryptsAndDecryptsMetaAccessToken() {
        String encrypted = encryptionService.encrypt("meta-token-value");

        assertThat(encrypted).doesNotContain("meta-token-value");
        assertThat(encryptionService.decrypt(encrypted)).isEqualTo("meta-token-value");
    }

    @Test
    void usesRandomIvForEveryEncryption() {
        String first = encryptionService.encrypt("same-token");
        String second = encryptionService.encrypt("same-token");

        assertThat(first).isNotEqualTo(second);
        assertThat(encryptionService.decrypt(first)).isEqualTo("same-token");
        assertThat(encryptionService.decrypt(second)).isEqualTo("same-token");
    }
}
