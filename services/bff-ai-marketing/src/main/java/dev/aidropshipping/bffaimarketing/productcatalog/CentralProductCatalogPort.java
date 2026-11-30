package dev.aidropshipping.bffaimarketing.productcatalog;

import java.util.Optional;

interface CentralProductCatalogPort {

    ProductCatalogLookup lookup(String productId);
}

record ProductCatalogLookup(
        boolean enabled,
        Optional<CentralProduct> product,
        String message
) {
}
