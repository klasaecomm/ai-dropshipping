package dev.aidropshipping.metaadsexchange.meta.application;

import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

class MetaApiErrorClassifierTests {

    @Test
    void identifiesLocalizedPagePermissionRejectionAndKeepsItThroughTheLaunchWrapper() {
        var cause = new com.facebook.ads.sdk.APIException("""
                {"error":{"message":"Invalid parameter","type":"OAuthException","code":100,
                "error_subcode":1885499,"is_transient":false,
                "error_user_title":"Brak uprawnienia reklamodawcy do strony",
                "error_user_msg":"Aby utworzyć reklamę, użytkownik musi mieć uprawnienie reklamodawcy do strony.",
                "fbtrace_id":"fixture-trace"}}
                """);
        var wrapped = new MetaFullLaunchJournal.UnconfirmedWriteException(cause);
        var failure = MetaApiErrorClassifier.classify(wrapped);
        assertThat(failure.code()).isEqualTo("META_PAGE_ADVERTISER_PERMISSION_MISSING");
        assertThat(failure.metaCode()).isEqualTo("100");
        assertThat(failure.metaSubcode()).isEqualTo("1885499");
        assertThat(wrapped.getMessage()).contains("Brak uprawnienia reklamodawcy do strony", "100/1885499");
        assertThat(MetaApiErrorClassifier.writeFailureDescription(wrapped)).isEqualTo(wrapped.getMessage());
    }

    @Test
    void durableWriteDiagnosisDoesNotExposeArbitraryProviderPayloadsOrTransportSecrets() {
        var cause = new com.facebook.ads.sdk.APIException("""
                {"error":{"code":100,"error_subcode":1885499,"message":"access_token=fixture-secret https://provider.example/private?token=fixture-secret"}}
                """);
        assertThat(MetaApiErrorClassifier.writeFailureDescription(cause))
                .contains("100/1885499").doesNotContain("fixture-secret", "provider.example", "access_token");
        var transport = new java.io.IOException("Lost response from https://provider.example/?access_token=fixture-secret");
        assertThat(new MetaFullLaunchJournal.UnconfirmedWriteException(transport).getMessage())
                .contains("nie potwierdziła").doesNotContain("fixture-secret", "provider.example", "access_token");
    }

    @Test
    void fullLaunchJournalPreservesProviderDiagnostics() {
        var cause = new com.facebook.ads.sdk.APIException("{\"error\":{\"message\":\"missing permission\",\"code\":200,\"fbtrace_id\":\"fixture-trace\"}}");
        var failure = MetaApiErrorClassifier.classify(new MetaFullLaunchJournal.UnconfirmedWriteException(cause));
        org.assertj.core.api.Assertions.assertThat(failure.code()).isEqualTo("META_PERMISSION_MISSING");
        org.assertj.core.api.Assertions.assertThat(failure.metaCode()).isEqualTo("200");
        org.assertj.core.api.Assertions.assertThat(failure.fbTraceId()).isEqualTo("fixture-trace");
    }

    @Test
    void classifiesApiAccessBlockedWithFbTraceId() {
        RuntimeException exception = new RuntimeException("""
                {"error":{"message":"API access blocked.","type":"OAuthException","code":200,"fbtrace_id":"AjpgDMgNb7alVmAlL5L_hcK"}}
                """);

        MetaApiErrorClassifier.MetaApiFailure failure = MetaApiErrorClassifier.classify(exception);

        assertThat(failure.code()).isEqualTo("META_API_ACCESS_BLOCKED");
        assertThat(failure.metaCode()).isEqualTo("200");
        assertThat(failure.fbTraceId()).isEqualTo("AjpgDMgNb7alVmAlL5L_hcK");
        assertThat(failure.advice()).contains("Marketing API access");
    }

    @Test
    void classifiesMissingAdsPermissions() {
        RuntimeException exception = new RuntimeException("""
                {"error":{"message":"(#200) Ad account owner has NOT grant ads_management or ads_read permission","type":"OAuthException","code":200}}
                """);

        MetaApiErrorClassifier.MetaApiFailure failure = MetaApiErrorClassifier.classify(exception);

        assertThat(failure.code()).isEqualTo("META_PERMISSION_MISSING");
        assertThat(failure.advice()).contains("ads_read/ads_management");
    }
}
