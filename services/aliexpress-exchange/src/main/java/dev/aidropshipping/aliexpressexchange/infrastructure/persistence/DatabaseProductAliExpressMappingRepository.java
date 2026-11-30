package dev.aidropshipping.aliexpressexchange.infrastructure.persistence;

import java.util.Optional;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Repository;
import dev.aidropshipping.aliexpressexchange.domain.model.LocalProductId;
import dev.aidropshipping.aliexpressexchange.domain.model.ProductAliExpressMapping;
import dev.aidropshipping.aliexpressexchange.domain.port.ProductAliExpressMappingRepository;

@Repository
@RequiredArgsConstructor
class DatabaseProductAliExpressMappingRepository implements ProductAliExpressMappingRepository {

    private final JpaProductAliExpressMappingRepository jpaRepository;
    private final ProductAliExpressMappingMapper mapper;

    @Override
    public Optional<ProductAliExpressMapping> findByLocalProductId(LocalProductId localProductId) {
        return jpaRepository.findByLocalProductId(localProductId.value())
                .map(mapper::toDomain);
    }

    @Override
    public ProductAliExpressMapping save(ProductAliExpressMapping mapping) {
        return jpaRepository.findByLocalProductId(mapping.localProductId().value())
                .map(existing -> {
                    mapper.updateEntity(mapping, existing);
                    return existing;
                })
                .or(() -> Optional.of(mapper.toEntity(mapping)))
                .map(jpaRepository::save)
                .map(mapper::toDomain)
                .orElseThrow();
    }
}
