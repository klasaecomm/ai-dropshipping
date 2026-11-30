package dev.aidropshipping.aliexpressexchange.domain.port;

import java.util.List;
import java.util.Optional;
import java.util.function.Supplier;
import dev.aidropshipping.aliexpressexchange.domain.model.AliExpressSourceCandidate;
import dev.aidropshipping.aliexpressexchange.domain.model.LocalProductId;
import dev.aidropshipping.aliexpressexchange.domain.model.ProductSourcingStrategy;

public interface ProductSourcingStrategyRepository {

    /** Holds one product's mutation lock until the callback and its transaction complete. */
    default <T> T withMutationLock(LocalProductId localProductId, Supplier<T> mutation) {
        // In-memory implementations have no independent database writers.
        return mutation.get();
    }

    List<ProductSourcingStrategy> findAll();

    Optional<ProductSourcingStrategy> findByLocalProductId(LocalProductId localProductId);

    Optional<AliExpressSourceCandidate> findSource(LocalProductId localProductId, Long sourceId);

    ProductSourcingStrategy save(ProductSourcingStrategy strategy);

    AliExpressSourceCandidate saveSource(AliExpressSourceCandidate source);

    void deleteSource(LocalProductId localProductId, Long sourceId);
}
