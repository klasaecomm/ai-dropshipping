package dev.aidropshipping.aliexpressexchange.domain.model;

import java.math.BigDecimal;
import java.util.List;
import java.util.Map;

/**
 * Source data returned by the supplier, without inferred specifications.
 * averageRating, reviewCount, ordersCount and store come straight from AliExpress
 * (product rating, number of reviews, units sold, seller ratings); missing values stay null.
 */
public record AliExpressProductDetails(
        String productId, String title, String descriptionHtml,
        List<Map<String, String>> properties, List<String> imageUrls,
        List<String> videoUrls, List<AliExpressSkuVariant> variants,
        BigDecimal averageRating, Integer reviewCount, Integer ordersCount, AliExpressStoreRating store
) { }
