package dev.aidropshipping.aliexpressexchange.infrastructure.persistence;

import java.util.Optional;
import org.springframework.data.jpa.repository.JpaRepository;

interface JpaProductAliExpressMappingRepository extends JpaRepository<ProductAliExpressMappingEntity, Long> {

    Optional<ProductAliExpressMappingEntity> findByLocalProductId(String localProductId);
}
