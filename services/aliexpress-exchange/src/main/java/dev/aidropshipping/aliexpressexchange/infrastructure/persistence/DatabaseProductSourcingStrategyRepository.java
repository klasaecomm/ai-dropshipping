package dev.aidropshipping.aliexpressexchange.infrastructure.persistence;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.function.Supplier;
import jakarta.persistence.EntityManager;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.annotation.Transactional;
import dev.aidropshipping.aliexpressexchange.domain.model.AliExpressSourceCandidate;
import dev.aidropshipping.aliexpressexchange.domain.service.AliExpressSourceSelectionException;
import dev.aidropshipping.aliexpressexchange.domain.model.LocalProductId;
import dev.aidropshipping.aliexpressexchange.domain.model.ProductSourcingStrategy;
import dev.aidropshipping.aliexpressexchange.domain.port.ProductSourcingStrategyRepository;

@Repository
@RequiredArgsConstructor
class DatabaseProductSourcingStrategyRepository implements ProductSourcingStrategyRepository {

    private final JpaProductAliExpressSourceRepository jpaRepository;
    private final ProductAliExpressSourceMapper mapper;
    private final EntityManager entityManager;

    @Override
    @Transactional
    public <T> T withMutationLock(LocalProductId localProductId, Supplier<T> mutation) {
        entityManager.createNativeQuery("INSERT INTO product_aliexpress_source_locks(local_product_id) VALUES (?1) ON CONFLICT DO NOTHING")
                .setParameter(1, localProductId.value()).executeUpdate();
        entityManager.createNativeQuery("SELECT local_product_id FROM product_aliexpress_source_locks WHERE local_product_id=?1 FOR UPDATE")
                .setParameter(1, localProductId.value()).getSingleResult();
        return mutation.get();
    }

    @Override
    public List<ProductSourcingStrategy> findAll() {
        Map<LocalProductId, List<AliExpressSourceCandidate>> grouped = new LinkedHashMap<>();
        jpaRepository.findAllByOrderByLocalProductIdAscPriorityAsc().stream()
                .map(mapper::toDomain)
                .forEach(source -> grouped
                        .computeIfAbsent(source.localProductId(), ignored -> new ArrayList<>())
                        .add(source));

        return grouped.entrySet().stream()
                .map(entry -> new ProductSourcingStrategy(entry.getKey(), entry.getValue()))
                .toList();
    }

    @Override
    public Optional<ProductSourcingStrategy> findByLocalProductId(LocalProductId localProductId) {
        List<AliExpressSourceCandidate> sources = jpaRepository.findByLocalProductIdOrderByPriorityAsc(localProductId.value())
                .stream()
                .map(mapper::toDomain)
                .toList();
        if (sources.isEmpty()) {
            return Optional.empty();
        }
        return Optional.of(new ProductSourcingStrategy(localProductId, sources));
    }

    @Override
    public Optional<AliExpressSourceCandidate> findSource(LocalProductId localProductId, Long sourceId) {
        return jpaRepository.findByIdAndLocalProductId(sourceId, localProductId.value())
                .map(mapper::toDomain);
    }

    @Override
    @Transactional
    public ProductSourcingStrategy save(ProductSourcingStrategy strategy) {
        return withMutationLock(strategy.localProductId(), () -> {
            List<ProductAliExpressSourceEntity> existing = jpaRepository.lockSources(strategy.localProductId().value());
            Map<Long, ProductAliExpressSourceEntity> byId = new LinkedHashMap<>();
            existing.forEach(entity -> byId.put(entity.getId(), entity));
            java.util.Set<Long> retainedIds = new java.util.HashSet<>();
            for (AliExpressSourceCandidate source : strategy.sources()) {
                if (source.sourceId() != null && (!byId.containsKey(source.sourceId()) || !retainedIds.add(source.sourceId()))) {
                    throw new AliExpressSourceSelectionException(strategy.localProductId(), "source id does not belong to this product or is repeated");
                }
            }
            // Temporarily free the unique priority slots within this transaction;
            // swapping priorities must not delete identities used by cached quotes,
            // open forms and FORCE_SOURCE order requests.
            for (int index = 0; index < existing.size(); index++) {
                existing.get(index).setPriority(-index - 1);
            }
            jpaRepository.flush();
            existing.stream().filter(entity -> !retainedIds.contains(entity.getId())).forEach(jpaRepository::delete);
            jpaRepository.flush();
            List<ProductAliExpressSourceEntity> saved = new ArrayList<>();
            for (AliExpressSourceCandidate source : strategy.sources()) {
                ProductAliExpressSourceEntity entity = source.sourceId() == null ? mapper.toEntity(source) : byId.get(source.sourceId());
                if (source.sourceId() != null) mapper.updateEntity(source, entity);
                saved.add(jpaRepository.save(entity));
            }
            jpaRepository.flush();
            return new ProductSourcingStrategy(strategy.localProductId(), saved.stream().map(mapper::toDomain).toList());
        });
    }

    @Override
    @Transactional
    public AliExpressSourceCandidate saveSource(AliExpressSourceCandidate source) {
        return withMutationLock(source.localProductId(), () -> {
            ProductAliExpressSourceEntity entity = source.sourceId() == null
                    ? mapper.toEntity(source)
                    : jpaRepository.findByIdAndLocalProductId(source.sourceId(), source.localProductId().value())
                    .map(existing -> {
                        mapper.updateEntity(source, existing);
                        return existing;
                    })
                    .orElseGet(() -> mapper.toEntity(source));

            return mapper.toDomain(jpaRepository.save(entity));
        });
    }

    @Override
    @Transactional
    public void deleteSource(LocalProductId localProductId, Long sourceId) {
        withMutationLock(localProductId, () -> {
            jpaRepository.findByIdAndLocalProductId(sourceId, localProductId.value())
                    .ifPresent(jpaRepository::delete);
                return null;
        });
    }
}
