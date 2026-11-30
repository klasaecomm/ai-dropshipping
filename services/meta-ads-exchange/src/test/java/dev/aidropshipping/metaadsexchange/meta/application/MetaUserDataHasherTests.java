package dev.aidropshipping.metaadsexchange.meta.application;

import org.junit.jupiter.api.Test;

import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

class MetaUserDataHasherTests {

    @Test
    void preservesAlreadySha256HashedAudienceValuesForSha256SchemaFields() {
        String phoneHash = "F057A25862FD0B26FF78F5AF704E5D535B11822BB22321839031683B9B450CB7";
        String externalIdHash = "E606E38B0D8C19B24CF0EE3808183162EA7CD63FF7912DBB22B5E803286B4446";

        List<List<String>> rows = MetaUserDataHasher.audienceRows(
                List.of("PHONE_SHA256", "EXTERN_ID_SHA256"),
                List.of(List.of(phoneHash, externalIdHash))
        );

        assertThat(rows)
                .containsExactly(List.of(
                        phoneHash.toLowerCase(),
                        externalIdHash.toLowerCase()
                ));
    }

    @Test
    void hashesRawAudienceValuesWhenSha256SchemaFieldReceivesRawInput() {
        List<List<String>> rows = MetaUserDataHasher.audienceRows(
                List.of("PHONE_SHA256"),
                List.of(List.of("+48 500-100-200"))
        );

        assertThat(rows)
                .containsExactly(List.of("f057a25862fd0b26ff78f5af704e5d535b11822bb22321839031683b9b450cb7"));
    }
}
