package dev.aidropshipping.metaadsexchange.meta.application;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.NullAndEmptySource;
import org.junit.jupiter.params.provider.ValueSource;
import dev.aidropshipping.metaadsexchange.meta.domain.MetaCreativeFormat;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAccountEntity;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAssetEntity;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAssetType;
import dev.aidropshipping.metaadsexchange.web.dto.MetaCreativeCarouselCardRequest;
import dev.aidropshipping.metaadsexchange.web.dto.MetaCreativeCreateRequest;
import dev.aidropshipping.metaadsexchange.web.dto.MetaPlacementCustomizationRuleRequest;
import dev.aidropshipping.metaadsexchange.web.dto.MetaPlacementRequest;

import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class MetaCreativeSpecFactoryTests {

    @ParameterizedTest
    @ValueSource(strings = {"https://example.com/video", "https://example.com/video?utm_campaign={{campaign.id}}&utm_content={{ad.id}}"})
    void buildsSingleVideoObjectStorySpec(String landingUrl) throws Exception {
        MetaAssetEntity video = uploadedVideo();

        MetaCreativeSpecFactory.PreparedCreative prepared = MetaCreativeSpecFactory.prepare(
                accountWithPage(),
                new MetaCreativeCreateRequest(
                        video.getId(),
                        "Video creative",
                        "Video headline",
                        "Video primary",
                        "Video description",
                        "LEARN_MORE",
                        landingUrl,
                        MetaCreativeFormat.SINGLE_VIDEO,
                        null
                ),
                List.of(video)
        );

        assertThat(prepared.format()).isEqualTo(MetaCreativeFormat.SINGLE_VIDEO);
        assertThat(prepared.primaryAssetId()).isEqualTo(video.getId());
        assertThat(prepared.assetIdsJson()).contains(video.getId().toString());
        assertThat(prepared.objectStorySpecJson())
                .contains("\"page_id\":\"page-1\"")
                .contains("\"video_id\":\"video-id\"")
                .contains("\"title\":\"Video headline\"")
                .contains("\"message\":\"Video primary\"");
        var videoData = new com.fasterxml.jackson.databind.ObjectMapper()
                .readTree(prepared.objectStorySpecJson()).path("video_data");
        assertThat(videoData.path("call_to_action").path("value").path("link").asText()).isEqualTo(landingUrl);
    }

    @Test
    void buildsCarouselObjectStorySpecWithImageAndVideoCards() {
        MetaAssetEntity image = uploadedImage("image-hash-1");
        MetaAssetEntity video = uploadedVideo();

        MetaCreativeSpecFactory.PreparedCreative prepared = MetaCreativeSpecFactory.prepare(
                accountWithPage(),
                new MetaCreativeCreateRequest(
                        null,
                        "Carousel creative",
                        "Main headline",
                        "Main primary",
                        "Main description",
                        "SHOP_NOW",
                        "https://example.com",
                        MetaCreativeFormat.CAROUSEL,
                        List.of(
                                new MetaCreativeCarouselCardRequest(
                                        image.getId(),
                                        "Image card",
                                        "Image description",
                                        "LEARN_MORE",
                                        "https://example.com/image"
                                ),
                                new MetaCreativeCarouselCardRequest(
                                        video.getId(),
                                        "Video card",
                                        "Video description",
                                        null,
                                        "https://example.com/video"
                                )
                        )
                ),
                List.of(image, video)
        );

        assertThat(prepared.format()).isEqualTo(MetaCreativeFormat.CAROUSEL);
        assertThat(prepared.primaryAssetId()).isEqualTo(image.getId());
        assertThat(prepared.objectStorySpecJson())
                .contains("\"child_attachments\"")
                .contains("\"image_hash\":\"image-hash-1\"")
                .contains("\"video_id\":\"video-id\"")
                .contains("\"name\":\"Image card\"")
                .contains("\"name\":\"Video card\"");
    }

    @Test
    void buildsCarouselPlacementCustomizationRules() {
        MetaAssetEntity image = uploadedImage("image-hash-1");
        MetaAssetEntity video = uploadedVideo();

        MetaCreativeSpecFactory.PreparedCreative prepared = MetaCreativeSpecFactory.prepare(
                accountWithPage(),
                new MetaCreativeCreateRequest(
                        null,
                        "Carousel creative",
                        "Main headline",
                        "Main primary",
                        "Main description",
                        "SHOP_NOW",
                        "https://example.com",
                        MetaCreativeFormat.CAROUSEL,
                        List.of(
                                new MetaCreativeCarouselCardRequest(
                                        image.getId(),
                                        "Image card",
                                        "Image description",
                                        "LEARN_MORE",
                                        "https://example.com/image"
                                ),
                                new MetaCreativeCarouselCardRequest(
                                        video.getId(),
                                        "Video card",
                                        "Video description",
                                        null,
                                        "https://example.com/video"
                                )
                        ),
                        null,
                        null,
                        null,
                        List.of(new MetaPlacementCustomizationRuleRequest(
                                new MetaPlacementRequest(
                                        List.of("instagram"),
                                        null,
                                        List.of("REELS", "STORY"),
                                        null,
                                        null
                                ),
                                null,
                                "Reels headline",
                                "Reels message",
                                "Reels description",
                                null,
                                "https://example.com/reels",
                                "image-hash-1",
                                null,
                                1L
                        ))
                ),
                List.of(image, video)
        );

        assertThat(prepared.objectStorySpecJson())
                .contains("\"customization_rules_spec\"")
                .contains("\"publisher_platforms\":[\"instagram\"]")
                .contains("\"instagram_positions\":[\"reels\",\"story\"]")
                .contains("\"name\":\"Reels headline\"")
                .contains("\"image_hash\":\"image-hash-1\"");
    }

    @Test
    void rejectsCarouselWithSingleCard() {
        MetaAssetEntity image = uploadedImage("image-hash-1");

        MetaCreativeCreateRequest request = new MetaCreativeCreateRequest(
                null,
                "Carousel creative",
                "Main headline",
                "Main primary",
                "Main description",
                "SHOP_NOW",
                "https://example.com",
                MetaCreativeFormat.CAROUSEL,
                List.of(new MetaCreativeCarouselCardRequest(
                        image.getId(),
                        "Only card",
                        "Description",
                        null,
                        "https://example.com/only"
                ))
        );

        assertThatThrownBy(() -> MetaCreativeSpecFactory.requestedAssetIds(request))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("between 2 and 10");
    }

    @Test
    void buildsCollectionObjectStorySpecWithInstantExperience() {
        MetaAssetEntity image = uploadedImage("image-hash-1");
        MetaAssetEntity video = uploadedVideo();

        MetaCreativeSpecFactory.PreparedCreative prepared = MetaCreativeSpecFactory.prepare(
                accountWithPage(),
                new MetaCreativeCreateRequest(
                        null,
                        "Collection creative",
                        "Collection headline",
                        "Collection primary",
                        "Collection description",
                        "SHOP_NOW",
                        "https://example.com",
                        MetaCreativeFormat.COLLECTION,
                        List.of(
                                new MetaCreativeCarouselCardRequest(
                                        image.getId(),
                                        "Image card",
                                        "Image description",
                                        null,
                                        "https://example.com/image"
                                ),
                                new MetaCreativeCarouselCardRequest(
                                        video.getId(),
                                        "Video card",
                                        "Video description",
                                        null,
                                        "https://example.com/video"
                                )
                        ),
                        "canvas-123",
                        null,
                        null
                ),
                List.of(image, video)
        );

        assertThat(prepared.format()).isEqualTo(MetaCreativeFormat.COLLECTION);
        assertThat(prepared.instantExperienceId()).isEqualTo("canvas-123");
        assertThat(prepared.objectStorySpecJson())
                .contains("\"format_option\":\"collection_video\"")
                .contains("\"collection_thumbnails\"")
                .contains("https://fb.com/canvas_doc/canvas-123")
                .contains("\"image_hash\":\"image-hash-1\"")
                .contains("\"video_id\":\"video-id\"");
    }

    @ParameterizedTest
    @NullAndEmptySource
    @ValueSource(strings = {"{{product.url}}", "{{product.url}}?utm_campaign={{campaign.id}}&utm_content={{ad.id}}"})
    void buildsDpaCatalogObjectStorySpecWithoutAssets(String landingUrl) throws Exception {
        MetaCreativeSpecFactory.PreparedCreative prepared = MetaCreativeSpecFactory.prepare(
                accountWithPage(),
                new MetaCreativeCreateRequest(
                        null,
                        "DPA creative",
                        null,
                        null,
                        null,
                        "SHOP_NOW",
                        landingUrl,
                        MetaCreativeFormat.DPA_CATALOG,
                        null,
                        null,
                        "catalog-123",
                        "product-set-123"
                ),
                List.of()
        );

        assertThat(prepared.format()).isEqualTo(MetaCreativeFormat.DPA_CATALOG);
        assertThat(prepared.primaryAssetId()).isNull();
        assertThat(prepared.assetIdsJson()).isEqualTo("[]");
        assertThat(prepared.productCatalogId()).isEqualTo("catalog-123");
        assertThat(prepared.productSetId()).isEqualTo("product-set-123");
        assertThat(prepared.objectStorySpecJson())
                .contains("\"template_data\"")
                .contains("\"boosted_product_set_id\":\"product-set-123\"")
                .contains("{{product.url}}")
                .contains("{{product.name}}");
        var template = new com.fasterxml.jackson.databind.ObjectMapper()
                .readTree(prepared.objectStorySpecJson()).path("template_data");
        String expectedUrl = landingUrl == null || landingUrl.isBlank() ? "{{product.url}}" : landingUrl;
        assertThat(template.path("link").asText()).isEqualTo(expectedUrl);
        assertThat(template.path("call_to_action").path("value").path("link").asText()).isEqualTo(expectedUrl);
    }

    @Test
    void rejectsVideoOrCarouselWithoutPageId() {
        MetaAssetEntity video = uploadedVideo();

        assertThatThrownBy(() -> MetaCreativeSpecFactory.prepare(
                accountWithoutPage(),
                new MetaCreativeCreateRequest(
                        video.getId(),
                        "Video creative",
                        "Video headline",
                        "Video primary",
                        "Video description",
                        "LEARN_MORE",
                        "https://example.com/video",
                        MetaCreativeFormat.SINGLE_VIDEO,
                        null
                ),
                List.of(video)
        ))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("pageId is required");
    }

    @Test
    void rejectsSingleImageWithoutPageIdBecauseMetaAdRequiresObjectStorySpec() {
        MetaAssetEntity image = uploadedImage("image-hash-1");

        assertThatThrownBy(() -> MetaCreativeSpecFactory.prepare(
                accountWithoutPage(),
                new MetaCreativeCreateRequest(
                        image.getId(),
                        "Image creative",
                        "Image headline",
                        "Image primary",
                        "Image description",
                        "LEARN_MORE",
                        "https://example.com/image",
                        MetaCreativeFormat.SINGLE_IMAGE,
                        null
                ),
                List.of(image)
        ))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("pageId is required");
    }

    @Test
    void preparesCreativeWhenRequestedAssetWasMaterializedUnderDifferentId() {
        java.util.UUID sourceAssetId = java.util.UUID.fromString("2ed34ac4-3b67-44ca-ac4d-f60a54a2ce53");
        MetaAssetEntity accountScopedAsset = uploadedImage("materialized-image-hash");

        MetaCreativeSpecFactory.PreparedCreative prepared = MetaCreativeSpecFactory.prepare(
                accountWithPage(),
                new MetaCreativeCreateRequest(
                        sourceAssetId,
                        "Image creative",
                        "Image headline",
                        "Image primary",
                        "Image description",
                        "LEARN_MORE",
                        "https://example.com/image",
                        MetaCreativeFormat.SINGLE_IMAGE,
                        null
                ),
                List.of(accountScopedAsset)
        );

        assertThat(prepared.primaryAssetId()).isEqualTo(accountScopedAsset.getId());
        assertThat(prepared.assetIdsJson()).contains(accountScopedAsset.getId().toString());
        assertThat(prepared.assetIdsJson()).doesNotContain(sourceAssetId.toString());
        assertThat(prepared.objectStorySpecJson()).contains("\"image_hash\":\"materialized-image-hash\"");
    }

    // Strona marki ze zlecenia: reklamy idą ze Strony marki produktu, nie ze Strony konta reklamowego.
    @Test
    void launchPageIdReplacesAccountPageInEveryFormatAndWorksWithoutAccountPage() throws Exception {
        MetaAssetEntity image = uploadedImage("image-hash-1");
        MetaAssetEntity video = uploadedVideo();
        var imageCreative = new dev.aidropshipping.metaadsexchange.web.dto.MetaFullLaunchCreativeRequest("Obraz", image.getId(), "Nagłówek", "Tekst", null,
                "SHOP_NOW", "https://sklep.example/?utm_content={{ad.id}}", MetaCreativeFormat.SINGLE_IMAGE, null);
        var videoCreative = new dev.aidropshipping.metaadsexchange.web.dto.MetaFullLaunchCreativeRequest("Wideo", video.getId(), "Nagłówek", "Tekst", null,
                "SHOP_NOW", "https://sklep.example/", MetaCreativeFormat.SINGLE_VIDEO, null);
        var json = new com.fasterxml.jackson.databind.ObjectMapper();

        for (MetaAccountEntity account : List.of(accountWithPage(), accountWithoutPage())) {
            var imageSpec = json.readTree(MetaCreativeSpecFactory.prepare(account, imageCreative, List.of(image), null, null, " 1000000000000001 ").objectStorySpecJson());
            var videoSpec = json.readTree(MetaCreativeSpecFactory.prepare(account, videoCreative, List.of(video), null, null, "1000000000000001").objectStorySpecJson());
            assertThat(imageSpec.path("page_id").asText()).isEqualTo("1000000000000001");
            assertThat(imageSpec.path("link_data").path("image_hash").asText()).isEqualTo("image-hash-1");
            assertThat(videoSpec.path("page_id").asText()).isEqualTo("1000000000000001");
            assertThat(videoSpec.path("video_data").path("video_id").asText()).isEqualTo("video-id");
        }
        // Bez Strony w zleceniu — dotychczasowa Strona konta.
        assertThat(json.readTree(MetaCreativeSpecFactory.prepare(accountWithPage(), imageCreative, List.of(image), null, null, null).objectStorySpecJson())
                .path("page_id").asText()).isEqualTo("page-1");
        assertThat(MetaCreativeSpecFactory.effectivePageId(accountWithPage(), null)).isEqualTo("page-1");
        assertThat(MetaCreativeSpecFactory.effectivePageId(accountWithPage(), "1000000000000003")).isEqualTo("1000000000000003");
    }

    @Test
    void creativeRequestCarriesItsOwnPageId() {
        MetaAssetEntity image = uploadedImage("image-hash-1");
        var request = new MetaCreativeCreateRequest(image.getId(), "Obraz", "Nagłówek", "Tekst", null, "SHOP_NOW", "https://sklep.example/",
                MetaCreativeFormat.SINGLE_IMAGE, null, null, null, null, null, "1000000000000003");
        assertThat(MetaCreativeSpecFactory.prepare(accountWithPage(), request, List.of(image)).objectStorySpecJson())
                .contains("\"page_id\":\"1000000000000003\"").doesNotContain("page-1");
    }

    @ParameterizedTest
    @ValueSource(strings = {"strona-marki", "123", "1000000000000001; DROP", "-1000000000000001", "act_1000000000000001"})
    void rejectsPageIdThatIsNotANumericFacebookPageId(String pageId) {
        MetaAssetEntity image = uploadedImage("image-hash-1");
        var creative = new dev.aidropshipping.metaadsexchange.web.dto.MetaFullLaunchCreativeRequest("Obraz", image.getId(), "Nagłówek", "Tekst", null,
                "SHOP_NOW", "https://sklep.example/", MetaCreativeFormat.SINGLE_IMAGE, null);
        assertThatThrownBy(() -> MetaCreativeSpecFactory.prepare(accountWithPage(), creative, List.of(image), null, null, pageId))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("pageId musi być numerycznym identyfikatorem Strony");
        assertThatThrownBy(() -> MetaCreativeRequestValidator.pageId(pageId, "pageId")).isInstanceOf(IllegalArgumentException.class);
    }

    @ParameterizedTest
    @NullAndEmptySource
    @ValueSource(strings = {"   "})
    void blankPageIdMeansAccountPage(String pageId) {
        assertThat(MetaCreativeRequestValidator.pageId(pageId, "pageId")).isNull();
    }

    private static MetaAccountEntity accountWithPage() {
        return MetaAccountEntity.create(MetaAccountEntity.MetaAccountCreation.builder()
                .ownerUserId("test-user")
                .name("Sandbox")
                .metaAccountId("act_123")
                .pageId("page-1")
                .encryptedAccessToken("encrypted-token")
                .build());
    }

    private static MetaAccountEntity accountWithoutPage() {
        return MetaAccountEntity.create(MetaAccountEntity.MetaAccountCreation.builder()
                .ownerUserId("test-user")
                .name("Sandbox")
                .metaAccountId("act_123")
                .encryptedAccessToken("encrypted-token")
                .build());
    }

    private static MetaAssetEntity uploadedImage(String imageHash) {
        MetaAssetEntity asset = MetaAssetEntity.create(MetaAssetEntity.MetaAssetCreation.builder()
                .ownerUserId("test-user")
                .metaAccountId(java.util.UUID.randomUUID())
                .storagePath("creative/image.png")
                .originalFilename("image.png")
                .mimeType("image/png")
                .sizeBytes(1024L)
                .type(MetaAssetType.IMAGE)
                .build());
        asset.markUploaded(imageHash, null);
        return asset;
    }

    private static MetaAssetEntity uploadedVideo() {
        MetaAssetEntity asset = MetaAssetEntity.create(MetaAssetEntity.MetaAssetCreation.builder()
                .ownerUserId("test-user")
                .metaAccountId(java.util.UUID.randomUUID())
                .storagePath("creative/video.mp4")
                .originalFilename("video.mp4")
                .mimeType("video/mp4")
                .sizeBytes(2048L)
                .type(MetaAssetType.VIDEO)
                .build());
        asset.markUploaded(null, "video-id");
        return asset;
    }
}
