package dev.aidropshipping.metaadsexchange.web.dto;

import java.time.Instant;
import java.util.UUID;

public record MetaCreativeResponse(
        UUID id,
        UUID metaAccountId,
        UUID assetId,
        String assetIdsJson,
        String metaCreativeId,
        String name,
        String headline,
        String primaryText,
        String description,
        String cta,
        String landingUrl,
        String format,
        String instantExperienceId,
        String productCatalogId,
        String productSetId,
        String status,
        String errorMessage,
        Instant createdAt,
        Instant updatedAt
) {
}
