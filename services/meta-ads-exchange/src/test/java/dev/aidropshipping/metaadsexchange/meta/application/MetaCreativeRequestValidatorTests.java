package dev.aidropshipping.metaadsexchange.meta.application;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.NullAndEmptySource;
import org.junit.jupiter.params.provider.ValueSource;
import dev.aidropshipping.metaadsexchange.meta.domain.MetaCreativeFormat;

import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class MetaCreativeRequestValidatorTests {

    @Test
    void acceptsAbsoluteHttpAndHttpsLandingUrls() {
        assertThat(MetaCreativeRequestValidator.landingUrl("https://example.com/landing", "landingUrl"))
                .isEqualTo("https://example.com/landing");
        assertThat(MetaCreativeRequestValidator.landingUrl("http://example.com/landing", "landingUrl"))
                .isEqualTo("http://example.com/landing");
    }

    @Test
    void rejectsRelativeOrNonHttpLandingUrls() {
        assertThatThrownBy(() -> MetaCreativeRequestValidator.landingUrl("/landing", "landingUrl"))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("absolute http or https URL");
        assertThatThrownBy(() -> MetaCreativeRequestValidator.landingUrl("ftp://example.com/file", "landingUrl"))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("absolute http or https URL");
    }

    @ParameterizedTest
    @ValueSource(strings = {
            "https://example.com/?utm_campaign={{campaign.id}}&utm_term={{adset.id}}&utm_content={{ad.id}}",
            "https://example.com/?campaign={{campaign.name}}&adset={{adset.name}}&ad={{ad.name}}",
            "https://example.com/?source={{site_source_name}}&placement={{placement}}",
            "https://example.com/?q=already%20encoded&ad={{ad.id}}#details"
    })
    void preservesTrackingTemplates(String url) {
        assertThat(MetaCreativeRequestValidator.landingUrl("  " + url + "  ", "landingUrl"))
                .isEqualTo(url);
    }

    @ParameterizedTest
    @ValueSource(strings = {
            "{{product.url}}",
            "{{product.url}}?utm_campaign={{campaign.id}}&utm_content={{ad.id}}",
            "{{product.url}}#details",
            "https://example.com/?utm_campaign={{campaign.id}}",
            "https://example.com/product"
    })
    void acceptsCatalogUrlsAndPreservesTemplates(String url) {
        assertThat(MetaCreativeRequestValidator.landingUrl(MetaCreativeFormat.DPA_CATALOG, "  " + url + "  ", "creative.landingUrl"))
                .isEqualTo(url);
    }

    @ParameterizedTest
    @NullAndEmptySource
    @ValueSource(strings = {"  "})
    void keepsOptionalCatalogUrlButRequiresUrlForOtherFormats(String url) {
        assertThat(MetaCreativeRequestValidator.landingUrl(MetaCreativeFormat.DPA_CATALOG, url, "landingUrl"))
                .isEqualTo(url);
        assertThatThrownBy(() -> MetaCreativeRequestValidator.landingUrl(url, "landingUrl"))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessage("landingUrl is required");
    }

    @ParameterizedTest
    @ValueSource(strings = {
            "{{product.url}}",
            "{{product.url}}?utm_campaign={{campaign.id}}",
            "https://{{campaign.name}}/landing",
            "https://example.com/#?ad={{ad.id}}",
            "https://example.com/?ad={{ad.id}}#{{campaign.id}}",
            "{{site_source_name}}://example.com/",
            "https://example.com/?utm_campaign={{campaign.unknown}}",
            "https://example.com/?utm_campaign={{campaign.id}",
            "https://example.com/?utm_campaign={{{campaign.id}}}",
            "https://example.com/?utm_campaign={{campaign.id}}&q=bad value",
            "https://example.com/?utm_campaign={{campaign.id}}&q=%ZZ",
            "/landing?utm_campaign={{campaign.id}}",
            "javascript:alert(1)?utm_campaign={{campaign.id}}"
    })
    void rejectsInvalidOrUnsupportedTemplatesForOrdinaryCreatives(String url) {
        assertThatThrownBy(() -> MetaCreativeRequestValidator.landingUrl(url, "creative.landingUrl"))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("creative.landingUrl");
    }

    @ParameterizedTest
    @ValueSource(strings = {
            "javascript:alert(1)?x={{product.url}}",
            "garbage {{product.url}}",
            "{{product.url}}evil.example",
            "{{product.url}}@evil.example",
            "{{product.url}}?q=bad value",
            "{{product.url}}?q=%ZZ",
            "{{product.url}}?q={{unknown}}",
            "{{product.url}",
            "{{{product.url}}}",
            "{{product.unknown}}",
            "https://{{product.url}}/landing",
            "/relative?x={{product.url}}"
    })
    void rejectsInvalidCatalogTemplates(String url) {
        assertThatThrownBy(() -> MetaCreativeRequestValidator.landingUrl(MetaCreativeFormat.DPA_CATALOG, url, "creative.landingUrl"))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("creative.landingUrl");
    }

    @Test
    void normalizesCallToActionToken() {
        assertThat(MetaCreativeRequestValidator.cta(" learn_more ", "cta"))
                .isEqualTo("LEARN_MORE");
    }

    @Test
    void rejectsUnsafeCallToActionTokenAndMissingAssetId() {
        assertThatThrownBy(() -> MetaCreativeRequestValidator.cta("LEARN MORE", "cta"))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("call-to-action token");
        assertThatThrownBy(() -> MetaCreativeRequestValidator.assetId(null))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("assetId is required");

        UUID assetId = UUID.randomUUID();
        assertThat(MetaCreativeRequestValidator.assetId(assetId)).isEqualTo(assetId);
    }
}
