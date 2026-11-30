package dev.aidropshipping.aliexpressexchange.domain.port;

import java.util.Optional;
import dev.aidropshipping.aliexpressexchange.domain.model.LocalProductId;
import dev.aidropshipping.aliexpressexchange.domain.model.ProductAliExpressMapping;

public interface ProductAliExpressMappingRepository {

    Optional<ProductAliExpressMapping> findByLocalProductId(LocalProductId localProductId);

    ProductAliExpressMapping save(ProductAliExpressMapping mapping);
}
