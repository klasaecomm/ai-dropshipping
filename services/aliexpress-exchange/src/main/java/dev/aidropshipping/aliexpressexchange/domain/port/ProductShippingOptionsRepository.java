package dev.aidropshipping.aliexpressexchange.domain.port;

import java.util.Optional;
import dev.aidropshipping.aliexpressexchange.domain.model.ProductShippingOptionsSnapshot;

public interface ProductShippingOptionsRepository {

    ProductShippingOptionsSnapshot save(ProductShippingOptionsSnapshot snapshot);

    Optional<ProductShippingOptionsSnapshot> findLatest(Long sourceId, String countryIsoCode, int quantity);
}
