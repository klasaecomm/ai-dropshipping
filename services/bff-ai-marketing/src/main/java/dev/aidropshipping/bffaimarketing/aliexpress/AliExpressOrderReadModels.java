package dev.aidropshipping.bffaimarketing.aliexpress;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.List;

record AliExpressProductOrdersResponse(String localProductId, List<AliExpressOrderResponse> orders) {
}

record AliExpressOrderResponse(
        String aliExpressOrderId,
        String externalOrderId,
        String localProductId,
        int quantity,
        String status,
        Instant statusUpdatedAt,
        AliExpressTrackingSnapshot tracking,
        AliExpressShippingAddressSnapshot shippingAddress,
        String logisticsServiceName,
        Instant createdAt,
        AliExpressMoneyAmount totalAmount
) {
}

record AliExpressTrackingSnapshot(String trackingNumber, String statusDescription, Instant updatedAt) {
}

record AliExpressShippingAddressSnapshot(
        String fullName,
        String phoneNumber,
        String countryIsoCode,
        String province,
        String city,
        String addressLine1,
        String addressLine2,
        String zipCode
) {
}

record AliExpressMoneyAmount(BigDecimal value, String currency) {
}
