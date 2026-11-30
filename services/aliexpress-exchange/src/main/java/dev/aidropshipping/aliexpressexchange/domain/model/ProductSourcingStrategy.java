package dev.aidropshipping.aliexpressexchange.domain.model;

import java.util.HashSet;
import java.util.List;
import java.util.Set;

public record ProductSourcingStrategy(
        LocalProductId localProductId,
        List<AliExpressSourceCandidate> sources
) {

    public ProductSourcingStrategy {
        if (localProductId == null) {
            throw new IllegalArgumentException("Local product id is required");
        }
        if (sources == null || sources.isEmpty()) {
            throw new IllegalArgumentException("At least one AliExpress source is required");
        }

        long primaryCount = sources.stream().filter(AliExpressSourceCandidate::primary).count();
        if (primaryCount != 1) {
            throw new IllegalArgumentException("Exactly one primary AliExpress source is required");
        }

        Set<Integer> priorities = new HashSet<>();
        for (AliExpressSourceCandidate source : sources) {
            if (!localProductId.equals(source.localProductId())) {
                throw new IllegalArgumentException("All sources must belong to the strategy local product id");
            }
            if (!priorities.add(source.priority())) {
                throw new IllegalArgumentException("AliExpress source priorities must be unique");
            }
        }

        sources = List.copyOf(sources.stream()
                .sorted((left, right) -> Integer.compare(left.priority(), right.priority()))
                .toList());
    }

    public AliExpressSourceCandidate primarySource() {
        return sources.stream()
                .filter(AliExpressSourceCandidate::primary)
                .findFirst()
                .orElseThrow();
    }

    public List<AliExpressSourceCandidate> enabledSourcesByPriority() {
        return sources.stream()
                .filter(AliExpressSourceCandidate::enabled)
                .toList();
    }
}
