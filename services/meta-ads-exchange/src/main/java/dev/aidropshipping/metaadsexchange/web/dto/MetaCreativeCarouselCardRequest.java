package dev.aidropshipping.metaadsexchange.web.dto;

import java.util.UUID;

public record MetaCreativeCarouselCardRequest(
        UUID assetId,
        String headline,
        String description,
        String cta,
        String landingUrl
) {
}
