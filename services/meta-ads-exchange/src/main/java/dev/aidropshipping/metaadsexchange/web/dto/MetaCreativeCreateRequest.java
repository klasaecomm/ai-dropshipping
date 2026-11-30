package dev.aidropshipping.metaadsexchange.web.dto;

import dev.aidropshipping.metaadsexchange.meta.domain.MetaCreativeFormat;

import java.util.List;
import java.util.UUID;

public record MetaCreativeCreateRequest(
        UUID assetId,
        String name,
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
        /** Opcjonalnie: Strona na Facebooku kreacji (object_story_spec.page_id); brak = Strona konta reklamowego. */
        String pageId
) {
    public MetaCreativeCreateRequest(
            UUID assetId,
            String name,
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
            List<MetaPlacementCustomizationRuleRequest> placementCustomizationRules
    ) {
        this(assetId, name, headline, primaryText, description, cta, landingUrl, format, carouselCards,
                instantExperienceId, productCatalogId, productSetId, placementCustomizationRules, null);
    }

    public MetaCreativeCreateRequest(
            UUID assetId,
            String name,
            String headline,
            String primaryText,
            String description,
            String cta,
            String landingUrl
    ) {
        this(assetId, name, headline, primaryText, description, cta, landingUrl, null, null, null, null, null, null, null);
    }

    public MetaCreativeCreateRequest(
            UUID assetId,
            String name,
            String headline,
            String primaryText,
            String description,
            String cta,
            String landingUrl,
            MetaCreativeFormat format,
            List<MetaCreativeCarouselCardRequest> carouselCards
    ) {
        this(assetId, name, headline, primaryText, description, cta, landingUrl, format, carouselCards, null, null, null, null, null);
    }

    public MetaCreativeCreateRequest(
            UUID assetId,
            String name,
            String headline,
            String primaryText,
            String description,
            String cta,
            String landingUrl,
            MetaCreativeFormat format,
            List<MetaCreativeCarouselCardRequest> carouselCards,
            String instantExperienceId,
            String productCatalogId,
            String productSetId
    ) {
        this(assetId, name, headline, primaryText, description, cta, landingUrl, format, carouselCards,
                instantExperienceId, productCatalogId, productSetId, null, null);
    }
}
