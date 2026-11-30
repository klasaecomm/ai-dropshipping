package dev.aidropshipping.aliexpressexchange.domain.model;

import java.math.BigDecimal;

/** Seller ratings reported by AliExpress for the store of a product; missing values stay null. */
public record AliExpressStoreRating(
        String storeId, String storeName,
        BigDecimal itemAsDescribedRating, BigDecimal communicationRating, BigDecimal shippingSpeedRating
) { }
