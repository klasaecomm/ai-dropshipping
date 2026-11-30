package dev.aidropshipping.metaadsexchange.config.meta;

import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

class MetaGraphApiPropertiesTests {

    @Test
    void defaultsToVersionedGraphApiBaseUrl() {
        MetaGraphApiProperties properties = new MetaGraphApiProperties(null, "verify-token");

        assertThat(properties.baseUrl()).isEqualTo("https://graph.facebook.com/v25.0");
    }

    @Test
    void keepsExplicitGraphApiBaseUrl() {
        MetaGraphApiProperties properties = new MetaGraphApiProperties(
                "https://graph.facebook.com/v99.0",
                "verify-token"
        );

        assertThat(properties.baseUrl()).isEqualTo("https://graph.facebook.com/v99.0");
    }
}
