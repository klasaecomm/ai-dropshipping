package dev.aidropshipping.metaadsexchange.meta.application;

import org.junit.jupiter.api.Test;
import dev.aidropshipping.metaadsexchange.web.dto.MetaAccountResponse;

import java.lang.reflect.RecordComponent;
import java.util.Arrays;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

class MetaAccountResponseSecurityTests {

    @Test
    void doesNotExposeMetaAccessTokenFields() {
        List<String> responseFields = Arrays.stream(MetaAccountResponse.class.getRecordComponents())
                .map(RecordComponent::getName)
                .toList();

        assertThat(responseFields)
                .isNotEmpty()
                .doesNotContain("accessToken", "encryptedAccessToken");
    }
}
