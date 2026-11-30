package dev.aidropshipping.metaadsexchange.web.dto;

public record MetaCatalogProductCreateRequest(
        String retailerId,
        String name,
        String description,
        String availability,
        String condition,
        String price,
        String currency,
        String url,
        String imageUrl,
        String brand
) {
}
