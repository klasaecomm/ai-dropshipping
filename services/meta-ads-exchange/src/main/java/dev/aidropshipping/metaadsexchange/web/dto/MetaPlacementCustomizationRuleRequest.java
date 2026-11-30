package dev.aidropshipping.metaadsexchange.web.dto;

public record MetaPlacementCustomizationRuleRequest(
        MetaPlacementRequest placement,
        String customizationSpecJson,
        String name,
        String message,
        String description,
        String caption,
        String link,
        String imageHash,
        String videoId,
        Long priority
) {
}
