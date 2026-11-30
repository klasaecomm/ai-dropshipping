package dev.aidropshipping.aliexpressexchange.infrastructure.persistence;

import java.util.List;
import org.springframework.data.jpa.repository.JpaRepository;

interface JpaProductShippingOptionRepository extends JpaRepository<ProductShippingOptionEntity, Long> {

    void deleteBySourceIdAndCountryIsoCodeAndQuantity(Long sourceId, String countryIsoCode, int quantity);

    List<ProductShippingOptionEntity> findBySourceIdAndCountryIsoCodeAndQuantityOrderByRefreshedAtDescOptionOrderAsc(
            Long sourceId,
            String countryIsoCode,
            int quantity
    );
}
