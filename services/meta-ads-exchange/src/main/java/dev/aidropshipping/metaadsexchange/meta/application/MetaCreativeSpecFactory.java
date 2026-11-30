package dev.aidropshipping.metaadsexchange.meta.application;

import com.facebook.ads.sdk.AdCreativeCollectionThumbnailInfo;
import com.facebook.ads.sdk.AdCreativeLinkData;
import com.facebook.ads.sdk.AdCreativeLinkDataChildAttachment;
import com.facebook.ads.sdk.AdCreativeObjectStorySpec;
import com.facebook.ads.sdk.AdCreativeVideoData;
import com.facebook.ads.sdk.AdCustomizationRuleSpec;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import dev.aidropshipping.metaadsexchange.meta.domain.MetaCreativeFormat;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAccountEntity;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAssetEntity;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAssetStatus;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAssetType;
import dev.aidropshipping.metaadsexchange.web.dto.MetaCreativeCarouselCardRequest;
import dev.aidropshipping.metaadsexchange.web.dto.MetaCreativeCreateRequest;
import dev.aidropshipping.metaadsexchange.web.dto.MetaFullLaunchCreativeRequest;
import dev.aidropshipping.metaadsexchange.web.dto.MetaPlacementCustomizationRuleRequest;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

final class MetaCreativeSpecFactory {

    private static final int MIN_CAROUSEL_CARDS = 2;
    private static final int MAX_CAROUSEL_CARDS = 10;
    private static final ObjectMapper OBJECT_MAPPER = new ObjectMapper().findAndRegisterModules();

    private MetaCreativeSpecFactory() {
    }

    static List<UUID> requestedAssetIds(MetaCreativeCreateRequest request) {
        return requestedAssetIds(CreativeInput.from(request));
    }

    static List<UUID> requestedAssetIds(MetaFullLaunchCreativeRequest request) {
        return requestedAssetIds(CreativeInput.from(request));
    }

    static PreparedCreative prepare(
            MetaAccountEntity account,
            MetaCreativeCreateRequest request,
            List<MetaAssetEntity> assets
    ) {
        return prepare(account, CreativeInput.from(request), assets);
    }

    static PreparedCreative prepare(
            MetaAccountEntity account,
            MetaFullLaunchCreativeRequest request,
            List<MetaAssetEntity> assets
    ) {
        return prepare(account, CreativeInput.from(request), assets);
    }

    static PreparedCreative prepare(
            MetaAccountEntity account,
            MetaFullLaunchCreativeRequest request,
            List<MetaAssetEntity> assets,
            String defaultProductCatalogId,
            String defaultProductSetId
    ) {
        return prepare(account, request, assets, defaultProductCatalogId, defaultProductSetId, null);
    }

    /** {@code pageId} = Strona całego zlecenia (np. Strona marki); null = Strona konta reklamowego. */
    static PreparedCreative prepare(
            MetaAccountEntity account,
            MetaFullLaunchCreativeRequest request,
            List<MetaAssetEntity> assets,
            String defaultProductCatalogId,
            String defaultProductSetId,
            String pageId
    ) {
        return prepare(account, CreativeInput.from(request, defaultProductCatalogId, defaultProductSetId, pageId), assets);
    }

    /** Strona, z której pójdzie reklama: wskazana w zleceniu albo — gdy brak — Strona konta reklamowego. */
    static String effectivePageId(MetaAccountEntity account, String pageId) {
        String requested = MetaCreativeRequestValidator.pageId(pageId, "pageId");
        return requested != null ? requested : normalize(account.getPageId());
    }

    private static PreparedCreative prepare(
            MetaAccountEntity account,
            CreativeInput input,
            List<MetaAssetEntity> assets
    ) {
        List<UUID> requestedAssetIds = requestedAssetIds(input);
        List<MetaAssetEntity> orderedAssets = orderAssetsForRequest(requestedAssetIds, assets);
        Map<UUID, MetaAssetType> media = new LinkedHashMap<>();
        for (int i = 0; i < requestedAssetIds.size(); i++) media.put(requestedAssetIds.get(i), orderedAssets.get(i).getType());
        validateMediaInput(account, input, media);
        List<UUID> preparedAssetIds = orderedAssets.stream()
                .map(MetaAssetEntity::getId)
                .toList();

        String objectStorySpecJson = switch (input.format()) {
            case SINGLE_IMAGE -> {
                requireSingleImage(orderedAssets.getFirst(), "assetId");
                yield buildSingleImageSpec(account, input, orderedAssets.getFirst());
            }
            case SINGLE_VIDEO -> buildSingleVideoSpec(account, input, orderedAssets.getFirst());
            case CAROUSEL -> buildCarouselSpec(account, input, orderedAssets);
            case COLLECTION -> buildCollectionSpec(account, input, orderedAssets);
            case DPA_CATALOG -> buildDpaCatalogSpec(account, input);
        };

        return new PreparedCreative(
                input.format(),
                orderedAssets.isEmpty() ? null : orderedAssets.getFirst().getId(),
                assetIdsJson(preparedAssetIds),
                objectStorySpecJson,
                normalize(input.instantExperienceId()),
                normalize(input.productCatalogId()),
                normalize(input.productSetId())
        );
    }

    static void validateLibraryInput(MetaAccountEntity account, MetaFullLaunchCreativeRequest request,
                                     Map<UUID, MetaAssetType> media, String productCatalogId, String productSetId, String pageId) {
        validateMediaInput(account, CreativeInput.from(request, productCatalogId, productSetId, pageId), media);
    }

    /** Shared semantic validation, before an external media ID exists. This never
     * invents upload status or hashes and never constructs an outbound creative. */
    private static void validateMediaInput(MetaAccountEntity account, CreativeInput input, Map<UUID, MetaAssetType> media) {
        List<UUID> ids = requestedAssetIds(input);
        for (UUID id : ids) if (!media.containsKey(id) || media.get(id) == null)
            throw new IllegalArgumentException("Missing selected creative file: " + id);
        objectStorySpec(account, input); // page requirement is identical before and after upload
        MetaCreativeRequestValidator.cta(input.cta(), "cta");
        if (input.format() == MetaCreativeFormat.DPA_CATALOG) {
            requireText(input.productCatalogId(), "productCatalogId");
            requireText(input.productSetId(), "productSetId");
            if (hasText(input.landingUrl())) MetaCreativeRequestValidator.landingUrl(MetaCreativeFormat.DPA_CATALOG, input.landingUrl(), "landingUrl");
        } else {
            MetaCreativeRequestValidator.landingUrl(input.landingUrl(), "landingUrl");
        }
        if (input.format() == MetaCreativeFormat.SINGLE_IMAGE && media.get(ids.getFirst()) != MetaAssetType.IMAGE)
            throw new IllegalArgumentException("Wybrana kreacja nie jest obrazem. Wybierz obraz w bibliotece.");
        if (input.format() == MetaCreativeFormat.SINGLE_VIDEO && media.get(ids.getFirst()) != MetaAssetType.VIDEO)
            throw new IllegalArgumentException("Wybrana kreacja nie jest wideo. Wybierz plik wideo w bibliotece.");
        if (input.format() == MetaCreativeFormat.COLLECTION) requireText(input.instantExperienceId(), "instantExperienceId");
        if (input.format() == MetaCreativeFormat.CAROUSEL || input.format() == MetaCreativeFormat.COLLECTION) {
            for (MetaCreativeCarouselCardRequest card : input.carouselCards()) {
                if (hasText(card.landingUrl())) MetaCreativeRequestValidator.landingUrl(card.landingUrl(), "carouselCards.landingUrl");
                MetaCreativeRequestValidator.cta(hasText(card.cta()) ? card.cta() : input.cta(), "carouselCards.cta");
                requireTextOrFallback(card.headline(), input.headline(), "carouselCards.headline");
            }
        }
        if (input.format() != MetaCreativeFormat.SINGLE_VIDEO) customizationRules(input);
    }

    private static List<UUID> requestedAssetIds(CreativeInput input) {
        if (input.format() == MetaCreativeFormat.CAROUSEL || input.format() == MetaCreativeFormat.COLLECTION) {
            return carouselAssetIds(input.carouselCards());
        }
        if (input.format() == MetaCreativeFormat.DPA_CATALOG) {
            return List.of();
        }
        return List.of(MetaCreativeRequestValidator.assetId(input.assetId()));
    }

    private static List<UUID> carouselAssetIds(List<MetaCreativeCarouselCardRequest> cards) {
        validateCarouselCardCount(cards);
        return cards.stream()
                .map(card -> MetaCreativeRequestValidator.assetId(card.assetId()))
                .toList();
    }

    private static String buildSingleImageSpec(
            MetaAccountEntity account,
            CreativeInput input,
            MetaAssetEntity asset
    ) {
        String landingUrl = MetaCreativeRequestValidator.landingUrl(input.landingUrl(), "landingUrl");
        AdCreativeLinkData linkData = new AdCreativeLinkData()
                .setFieldLink(landingUrl)
                .setFieldName(input.headline())
                .setFieldMessage(input.primaryText())
                .setFieldDescription(input.description())
                .setFieldImageHash(asset.getMetaImageHash())
                .setFieldCallToAction(callToActionJson(input.cta(), landingUrl));
        return objectStorySpec(account, input)
                .setFieldLinkData(linkData)
                .toString();
    }

    private static String buildSingleVideoSpec(
            MetaAccountEntity account,
            CreativeInput input,
            MetaAssetEntity asset
    ) {
        requireSingleVideo(asset, "assetId");
        String landingUrl = MetaCreativeRequestValidator.landingUrl(input.landingUrl(), "landingUrl");
        AdCreativeVideoData videoData = new AdCreativeVideoData()
                .setFieldVideoId(asset.getMetaVideoId())
                .setFieldTitle(input.headline())
                .setFieldMessage(input.primaryText())
                .setFieldLinkDescription(input.description())
                .setFieldCallToAction(callToActionJson(input.cta(), landingUrl));
        // Meta placement customization is supported on link/template data. Video placement variants need asset-feed specs.
        return objectStorySpec(account, input)
                .setFieldVideoData(videoData)
                .toString();
    }

    private static String buildCarouselSpec(
            MetaAccountEntity account,
            CreativeInput input,
            List<MetaAssetEntity> assets
    ) {
        String landingUrl = MetaCreativeRequestValidator.landingUrl(input.landingUrl(), "landingUrl");
        List<AdCreativeLinkDataChildAttachment> attachments = childAttachments(input, assets, landingUrl);
        AdCreativeLinkData linkData = new AdCreativeLinkData()
                .setFieldLink(landingUrl)
                .setFieldName(input.headline())
                .setFieldMessage(input.primaryText())
                .setFieldDescription(input.description())
                .setFieldCallToAction(callToActionJson(input.cta(), landingUrl))
                .setFieldCustomizationRulesSpec(customizationRules(input))
                .setFieldChildAttachments(attachments)
                .setFieldMultiShareEndCard(false);
        return objectStorySpec(account, input)
                .setFieldLinkData(linkData)
                .toString();
    }

    private static String buildCollectionSpec(
            MetaAccountEntity account,
            CreativeInput input,
            List<MetaAssetEntity> assets
    ) {
        String instantExperienceId = requireText(input.instantExperienceId(), "instantExperienceId");
        String instantExperienceUrl = instantExperienceUrl(instantExperienceId);
        List<AdCreativeLinkDataChildAttachment> attachments = childAttachments(input, assets, instantExperienceUrl);
        List<AdCreativeCollectionThumbnailInfo> thumbnails = new ArrayList<>();
        for (int index = 0; index < attachments.size(); index++) {
            thumbnails.add(new AdCreativeCollectionThumbnailInfo().setFieldElementChildIndex((long) index));
        }
        AdCreativeLinkData linkData = new AdCreativeLinkData()
                .setFieldLink(instantExperienceUrl)
                .setFieldName(input.headline())
                .setFieldMessage(input.primaryText())
                .setFieldDescription(input.description())
                .setFieldCallToAction(callToActionJson(input.cta(), instantExperienceUrl))
                .setFieldFormatOption(AdCreativeLinkData.EnumFormatOption.VALUE_COLLECTION_VIDEO)
                .setFieldCustomizationRulesSpec(customizationRules(input))
                .setFieldChildAttachments(attachments)
                .setFieldCollectionThumbnails(thumbnails)
                .setFieldMultiShareEndCard(false);
        return objectStorySpec(account, input)
                .setFieldLinkData(linkData)
                .toString();
    }

    private static String buildDpaCatalogSpec(MetaAccountEntity account, CreativeInput input) {
        String productCatalogId = requireText(input.productCatalogId(), "productCatalogId");
        String productSetId = requireText(input.productSetId(), "productSetId");
        String landingUrl = hasText(input.landingUrl())
                ? MetaCreativeRequestValidator.landingUrl(MetaCreativeFormat.DPA_CATALOG, input.landingUrl(), "landingUrl")
                : "{{product.url}}";
        AdCreativeLinkData templateData = new AdCreativeLinkData()
                .setFieldLink(landingUrl)
                .setFieldName(hasText(input.headline()) ? input.headline().trim() : "{{product.name}}")
                .setFieldMessage(hasText(input.primaryText()) ? input.primaryText().trim() : "{{product.description}}")
                .setFieldDescription(hasText(input.description()) ? input.description().trim() : "{{product.price}}")
                .setFieldCallToAction(callToActionJson(input.cta(), landingUrl))
                .setFieldCustomizationRulesSpec(customizationRules(input))
                .setFieldBoostedProductSetId(productSetId);
        return objectStorySpec(account, input)
                .setFieldTemplateData(templateData)
                .toString();
    }

    private static List<AdCreativeLinkDataChildAttachment> childAttachments(
            CreativeInput input,
            List<MetaAssetEntity> assets,
            String defaultLandingUrl
    ) {
        validateCarouselCardCount(input.carouselCards());
        List<MetaAssetEntity> orderedAssets = orderAssetsForRequest(carouselAssetIds(input.carouselCards()), assets);
        List<AdCreativeLinkDataChildAttachment> attachments = new ArrayList<>();
        for (int index = 0; index < input.carouselCards().size(); index++) {
            MetaCreativeCarouselCardRequest card = input.carouselCards().get(index);
            MetaAssetEntity asset = orderedAssets.get(index);
            requireCarouselAsset(asset, "carouselCards.assetId");
            String cardLandingUrl = hasText(card.landingUrl())
                    ? MetaCreativeRequestValidator.landingUrl(card.landingUrl(), "carouselCards.landingUrl")
                    : defaultLandingUrl;
            String cardCta = MetaCreativeRequestValidator.cta(
                    hasText(card.cta()) ? card.cta() : input.cta(),
                    "carouselCards.cta"
            );
            AdCreativeLinkDataChildAttachment attachment = new AdCreativeLinkDataChildAttachment()
                    .setFieldName(requireTextOrFallback(card.headline(), input.headline(), "carouselCards.headline"))
                    .setFieldDescription(hasText(card.description()) ? card.description().trim() : input.description())
                    .setFieldLink(cardLandingUrl)
                    .setFieldCallToAction(callToActionJson(cardCta, cardLandingUrl));
            if (asset.getType() == MetaAssetType.IMAGE) {
                attachment.setFieldImageHash(asset.getMetaImageHash());
            } else {
                attachment.setFieldVideoId(asset.getMetaVideoId());
            }
            attachments.add(attachment);
        }
        return attachments;
    }

    // Strona marki ze zlecenia ma pierwszeństwo przed Stroną konta;
    // bez niej zostaje dotychczasowa Strona konta reklamowego. Tożsamości Instagrama nie ustawiamy: Meta bierze konto
    // powiązane ze Stroną (albo Instagram w imieniu Strony).
    private static AdCreativeObjectStorySpec objectStorySpec(MetaAccountEntity account, CreativeInput input) {
        if (input.pageId() != null) {
            return new AdCreativeObjectStorySpec().setFieldPageId(input.pageId());
        }
        if (!hasText(account.getPageId())) {
            throw new IllegalArgumentException("pageId is required on meta account for campaign launch creatives");
        }
        return new AdCreativeObjectStorySpec().setFieldPageId(account.getPageId().trim());
    }

    private static List<AdCustomizationRuleSpec> customizationRules(CreativeInput input) {
        if (input.placementCustomizationRules() == null || input.placementCustomizationRules().isEmpty()) {
            return null;
        }
        return input.placementCustomizationRules().stream()
                .map(MetaCreativeSpecFactory::customizationRule)
                .toList();
    }

    private static AdCustomizationRuleSpec customizationRule(MetaPlacementCustomizationRuleRequest request) {
        if (request == null) {
            throw new IllegalArgumentException("placementCustomizationRules entry is required");
        }
        Object customizationSpec = customizationSpec(request);
        AdCustomizationRuleSpec rule = new AdCustomizationRuleSpec()
                .setFieldCustomizationSpec(customizationSpec);
        if (hasText(request.name())) {
            rule.setFieldName(request.name().trim());
        }
        if (hasText(request.message())) {
            rule.setFieldMessage(request.message().trim());
        }
        if (hasText(request.description())) {
            rule.setFieldDescription(request.description().trim());
        }
        if (hasText(request.caption())) {
            rule.setFieldCaption(request.caption().trim());
        }
        if (hasText(request.link())) {
            rule.setFieldLink(MetaCreativeRequestValidator.landingUrl(request.link(), "placementCustomizationRules.link"));
        }
        if (hasText(request.imageHash())) {
            rule.setFieldImageHash(request.imageHash().trim());
        }
        if (hasText(request.videoId())) {
            try {
                rule.setFieldVideoId(Long.valueOf(request.videoId().trim()));
            } catch (NumberFormatException exception) {
                throw new IllegalArgumentException("placementCustomizationRules.videoId must be numeric", exception);
            }
        }
        if (request.priority() != null) {
            if (request.priority() < 0) {
                throw new IllegalArgumentException("placementCustomizationRules.priority must be non-negative");
            }
            rule.setFieldPriority(request.priority());
        }
        return rule;
    }

    private static Object customizationSpec(MetaPlacementCustomizationRuleRequest request) {
        JsonNode explicit = MetaPlacementSpecFactory.customizationSpecJson(request.customizationSpecJson(), OBJECT_MAPPER);
        if (explicit != null) {
            return OBJECT_MAPPER.convertValue(explicit, Map.class);
        }
        return MetaPlacementSpecFactory.customizationSpec(request.placement(), OBJECT_MAPPER);
    }

    private static void requireSingleImage(MetaAssetEntity asset, String fieldName) {
        requireUploaded(asset, fieldName);
        if (asset.getType() != MetaAssetType.IMAGE || !hasText(asset.getMetaImageHash())) {
            throw new IllegalArgumentException(fieldName + " must reference an uploaded image asset with metaImageHash");
        }
    }

    private static void requireSingleVideo(MetaAssetEntity asset, String fieldName) {
        requireUploaded(asset, fieldName);
        if (asset.getType() != MetaAssetType.VIDEO || !hasText(asset.getMetaVideoId())) {
            throw new IllegalArgumentException(fieldName + " must reference an uploaded video asset with metaVideoId");
        }
    }

    private static void requireCarouselAsset(MetaAssetEntity asset, String fieldName) {
        requireUploaded(asset, fieldName);
        if (asset.getType() == MetaAssetType.IMAGE && hasText(asset.getMetaImageHash())) {
            return;
        }
        if (asset.getType() == MetaAssetType.VIDEO && hasText(asset.getMetaVideoId())) {
            return;
        }
        throw new IllegalArgumentException(fieldName + " must reference uploaded image/video assets with Meta media ids");
    }

    private static void requireUploaded(MetaAssetEntity asset, String fieldName) {
        if (asset.getStatus() != MetaAssetStatus.UPLOADED) {
            throw new IllegalArgumentException(fieldName + " must reference an uploaded Meta asset");
        }
    }

    private static List<MetaAssetEntity> orderAssetsForRequest(List<UUID> requestedAssetIds, List<MetaAssetEntity> assets) {
        Map<UUID, MetaAssetEntity> assetsById = orderedAssetsById(assets);
        List<MetaAssetEntity> orderedAssets = new ArrayList<>();
        for (int index = 0; index < requestedAssetIds.size(); index++) {
            UUID requestedAssetId = requestedAssetIds.get(index);
            MetaAssetEntity asset = assetsById.get(requestedAssetId);
            if (asset == null && assets.size() == requestedAssetIds.size()) {
                asset = assets.get(index);
            }
            if (asset == null) {
                throw new IllegalArgumentException("Meta asset not loaded: " + requestedAssetId);
            }
            orderedAssets.add(asset);
        }
        return orderedAssets;
    }

    private static Map<UUID, MetaAssetEntity> orderedAssetsById(List<MetaAssetEntity> assets) {
        Map<UUID, MetaAssetEntity> result = new LinkedHashMap<>();
        for (MetaAssetEntity asset : assets) {
            result.put(asset.getId(), asset);
        }
        return result;
    }

    private static void validateCarouselCardCount(List<MetaCreativeCarouselCardRequest> cards) {
        if (cards == null || cards.size() < MIN_CAROUSEL_CARDS || cards.size() > MAX_CAROUSEL_CARDS) {
            throw new IllegalArgumentException("carouselCards must contain between 2 and 10 cards");
        }
    }

    private static MetaCreativeFormat effectiveFormat(MetaCreativeFormat format) {
        return format != null ? format : MetaCreativeFormat.SINGLE_IMAGE;
    }

    private static String callToActionJson(String cta, String landingUrl) {
        String type = cta != null && !cta.isBlank() ? cta : "LEARN_MORE";
        return "{\"type\":\"" + escape(type) + "\",\"value\":{\"link\":\"" + escape(landingUrl) + "\"}}";
    }

    private static String assetIdsJson(List<UUID> assetIds) {
        return assetIds.stream()
                .map(UUID::toString)
                .map(value -> "\"" + value + "\"")
                .collect(java.util.stream.Collectors.joining(",", "[", "]"));
    }

    private static String instantExperienceUrl(String instantExperienceId) {
        return "https://fb.com/canvas_doc/" + escape(instantExperienceId);
    }

    private static String requireText(String value, String fieldName) {
        if (!hasText(value)) {
            throw new IllegalArgumentException(fieldName + " is required");
        }
        return value.trim();
    }

    private static String requireTextOrFallback(String value, String fallback, String fieldName) {
        if (hasText(value)) {
            return value.trim();
        }
        if (hasText(fallback)) {
            return fallback.trim();
        }
        throw new IllegalArgumentException(fieldName + " is required");
    }

    private static boolean hasText(String value) {
        return value != null && !value.isBlank();
    }

    private static String normalize(String value) {
        return hasText(value) ? value.trim() : null;
    }

    private static String escape(String value) {
        return value == null ? "" : value.replace("\\", "\\\\").replace("\"", "\\\"");
    }

    record PreparedCreative(
            MetaCreativeFormat format,
            UUID primaryAssetId,
            String assetIdsJson,
            String objectStorySpecJson,
            String instantExperienceId,
            String productCatalogId,
            String productSetId
    ) {
    }

    private record CreativeInput(
            UUID assetId,
            String headline,
            String primaryText,
            String description,
            String cta,
            String landingUrl,
            MetaCreativeFormat format,
            List<MetaCreativeCarouselCardRequest> carouselCards,
            String instantExperienceId,
            String productCatalogId,
            String productSetId,
            List<MetaPlacementCustomizationRuleRequest> placementCustomizationRules,
            String pageId
    ) {
        static CreativeInput from(MetaCreativeCreateRequest request) {
            return new CreativeInput(
                    request.assetId(),
                    request.headline(),
                    request.primaryText(),
                    request.description(),
                    MetaCreativeRequestValidator.cta(request.cta(), "cta"),
                    request.landingUrl(),
                    effectiveFormat(request.format()),
                    request.carouselCards(),
                    request.instantExperienceId(),
                    request.productCatalogId(),
                    request.productSetId(),
                    request.placementCustomizationRules(),
                    MetaCreativeRequestValidator.pageId(request.pageId(), "pageId")
            );
        }

        static CreativeInput from(MetaFullLaunchCreativeRequest request) {
            return from(request, null, null, null);
        }

        static CreativeInput from(
                MetaFullLaunchCreativeRequest request,
                String defaultProductCatalogId,
                String defaultProductSetId,
                String pageId
        ) {
            return new CreativeInput(
                    request.assetId(),
                    request.headline(),
                    request.primaryText(),
                    request.description(),
                    MetaCreativeRequestValidator.cta(request.cta(), "creative.cta"),
                    request.landingUrl(),
                    effectiveFormat(request.format()),
                    request.carouselCards(),
                    request.instantExperienceId(),
                    hasText(request.productCatalogId()) ? request.productCatalogId() : defaultProductCatalogId,
                    hasText(request.productSetId()) ? request.productSetId() : defaultProductSetId,
                    request.placementCustomizationRules(),
                    MetaCreativeRequestValidator.pageId(pageId, "pageId")
            );
        }
    }
}
