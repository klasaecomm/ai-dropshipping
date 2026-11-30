package dev.aidropshipping.aliexpressexchange.domain.model;

public record LocalProductId(String value) {

    public LocalProductId {
        if (value == null || value.isBlank()) {
            throw new IllegalArgumentException("Local product id is required");
        }
    }
}
