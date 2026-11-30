package dev.aidropshipping.metaadsexchange.web.dto;

import dev.aidropshipping.metaadsexchange.meta.domain.MetaCreativeFormat;

import java.util.List;
import java.util.UUID;

public record MetaFullLaunchCreativeRequest(
        String name,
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
        List<MetaPlacementCustomizationRuleRequest> placementCustomizationRules
) {
    public MetaFullLaunchCreativeRequest(
            String name,
            UUID assetId,
            String headline,
            String primaryText,
            String description,
            String cta,
            String landingUrl
    ) {
        this(name, assetId, headline, primaryText, description, cta, landingUrl, null, null, null, null, null, null);
    }

    public MetaFullLaunchCreativeRequest(
            String name,
            UUID assetId,
            String headline,
            String primaryText,
            String description,
            String cta,
            String landingUrl,
            MetaCreativeFormat format,
            List<MetaCreativeCarouselCardRequest> carouselCards
    ) {
        this(name, assetId, headline, primaryText, description, cta, landingUrl, format, carouselCards, null, null, null, null);
    }

    public MetaFullLaunchCreativeRequest(
            String name,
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
            String productSetId
    ) {
        this(name, assetId, headline, primaryText, description, cta, landingUrl, format, carouselCards,
                instantExperienceId, productCatalogId, productSetId, null);
    }
}
