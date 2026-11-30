package dev.aidropshipping.aliexpressexchange.infrastructure.persistence;

import java.util.List;
import java.util.Optional;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.annotation.Transactional;
import dev.aidropshipping.aliexpressexchange.domain.model.AliExpressShippingOption;
import dev.aidropshipping.aliexpressexchange.domain.model.ProductShippingOptionsSnapshot;
import dev.aidropshipping.aliexpressexchange.domain.port.ProductShippingOptionsRepository;

@Repository
@RequiredArgsConstructor
class DatabaseProductShippingOptionsRepository implements ProductShippingOptionsRepository {

    private final JpaProductShippingOptionRepository jpaRepository;
    private final ProductShippingOptionMapper mapper;

    @Override
    @Transactional
    public ProductShippingOptionsSnapshot save(ProductShippingOptionsSnapshot snapshot) {
        jpaRepository.deleteBySourceIdAndCountryIsoCodeAndQuantity(
                snapshot.sourceId(),
                snapshot.countryIsoCode(),
                snapshot.quantity()
        );
        List<ProductShippingOptionEntity> entities = new java.util.ArrayList<>();
        for (int index = 0; index < snapshot.options().size(); index++) {
            entities.add(jpaRepository.save(toEntity(snapshot, snapshot.options().get(index), index)));
        }
        return new ProductShippingOptionsSnapshot(
                snapshot.sourceId(),
                snapshot.localProductId(),
                snapshot.aliExpressProductId(),
                snapshot.aliExpressSkuId(),
                snapshot.countryIsoCode(),
                snapshot.quantity(),
                snapshot.refreshedAt(),
                entities.stream().map(mapper::toDomain).toList(),
                snapshot.unitCostAmount(),
                snapshot.unitCostCurrency()
        );
    }

    @Override
    public Optional<ProductShippingOptionsSnapshot> findLatest(Long sourceId, String countryIsoCode, int quantity) {
        List<ProductShippingOptionEntity> entities =
                jpaRepository.findBySourceIdAndCountryIsoCodeAndQuantityOrderByRefreshedAtDescOptionOrderAsc(
                        sourceId,
                        countryIsoCode,
                        quantity
                );
        if (entities.isEmpty()) {
            return Optional.empty();
        }
        ProductShippingOptionEntity first = entities.getFirst();
        return Optional.of(new ProductShippingOptionsSnapshot(
                first.getSourceId(),
                mapper.mapLocalProductId(first.getLocalProductId()),
                mapper.mapAliExpressProductId(first.getAliExpressProductId()),
                mapper.mapAliExpressSkuId(first.getAliExpressSkuId()),
                first.getCountryIsoCode(),
                first.getQuantity(),
                first.getRefreshedAt(),
                entities.stream()
                        .filter(entity -> first.getRefreshedAt().equals(entity.getRefreshedAt()))
                        .map(mapper::toDomain)
                        .toList(),
                first.getUnitCostAmount(),
                first.getUnitCostCurrency()
        ));
    }

    private ProductShippingOptionEntity toEntity(
            ProductShippingOptionsSnapshot snapshot,
            AliExpressShippingOption option,
            int optionOrder
    ) {
        ProductShippingOptionEntity entity = mapper.toEntity(option);
        entity.setSourceId(snapshot.sourceId());
        entity.setLocalProductId(snapshot.localProductId().value());
        entity.setAliExpressProductId(snapshot.aliExpressProductId().value());
        entity.setAliExpressSkuId(snapshot.aliExpressSkuId().value());
        entity.setCountryIsoCode(snapshot.countryIsoCode());
        entity.setQuantity(snapshot.quantity());
        entity.setOptionOrder(optionOrder);
        entity.setUnitCostAmount(snapshot.unitCostAmount());
        entity.setUnitCostCurrency(snapshot.unitCostCurrency());
        entity.setRefreshedAt(snapshot.refreshedAt());
        return entity;
    }
}
