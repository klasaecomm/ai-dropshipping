package dev.aidropshipping.aliexpressexchange.domain.port;

import dev.aidropshipping.aliexpressexchange.domain.model.LocalProductId;

public interface ProductCatalogPort {

    void requireProductExists(LocalProductId localProductId);
}
