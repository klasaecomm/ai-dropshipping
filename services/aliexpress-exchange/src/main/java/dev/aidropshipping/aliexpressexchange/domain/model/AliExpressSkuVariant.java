package dev.aidropshipping.aliexpressexchange.domain.model;

import java.math.BigDecimal;

/**
 * Wariant produktu u dostawcy.
 *
 * <p>{@code offerSalePrice} to cena, którą płacimy MY jako dropshipper — a nie
 * cena z karty produktu widziana przez kupującego na AliExpressie. Potrafią się
 * różnić dwukrotnie, więc mylenie ich zaniża albo zawyża próg opłacalności
 * sprzedaży.
 */
public record AliExpressSkuVariant(
        String skuId,
        String skuAttr,
        String label,
        Integer stock,
        Boolean saleable,
        String imageUrl,
        BigDecimal offerSalePrice,
        String currency
) {
    public AliExpressSkuVariant {
        if (skuId == null || skuId.isBlank()) {
            throw new IllegalArgumentException("AliExpress SKU id is required");
        }
    }
}
