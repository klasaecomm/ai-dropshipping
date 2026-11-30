package dev.aidropshipping.aliexpressexchange.infrastructure.aliexpress.sandbox;

import java.time.Instant;
import java.util.List;
import dev.aidropshipping.aliexpressexchange.domain.model.AliExpressOrderItem;
import dev.aidropshipping.aliexpressexchange.domain.model.CustomerShippingAddress;

record SandboxAliExpressOrder(
        String aliExpressOrderId,
        String externalOrderId,
        CustomerShippingAddress shippingAddress,
        List<AliExpressOrderItem> items,
        String orderStatus,
        String trackingNumber,
        String trackingStatus,
        Instant createdAt
) {

    SandboxAliExpressOrder {
        items = List.copyOf(items);
    }
}
