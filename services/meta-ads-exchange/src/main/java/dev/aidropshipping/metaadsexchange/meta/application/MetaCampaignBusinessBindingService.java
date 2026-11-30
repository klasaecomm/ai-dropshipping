package dev.aidropshipping.metaadsexchange.meta.application;

import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaCampaignEntity;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaCampaignLaunchRequestRepository;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaFullLaunchRequestRepository;

import java.util.Collection;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

@Service
@RequiredArgsConstructor
public class MetaCampaignBusinessBindingService {
    private final MetaFullLaunchRequestRepository fullLaunchRepository;
    private final MetaCampaignLaunchRequestRepository campaignLaunchRepository;
    private final MetaCampaignCopyLineage copyLineage;

    /** Caller has already resolved and authorized the account and its cached campaigns. */
    @Transactional(readOnly = true)
    public Map<String, MetaCampaignBusinessBinding> resolve(
            UUID accountId, String ownerUserId, String adAccountId, Collection<MetaCampaignEntity> campaigns) {
        Map<String, Candidates> candidates = new HashMap<>();
        for (MetaCampaignEntity campaign : campaigns) {
            if (!adAccountId.equals(campaign.getAdAccountId())) {
                throw new IllegalArgumentException("Campaign does not belong to the requested account");
            }
            candidates.put(campaign.getMetaCampaignId(), new Candidates());
        }
        if (candidates.isEmpty()) return Map.of();
        Set<String> roots = Set.copyOf(candidates.keySet());
        Set<String> ids = new HashSet<>(roots);
        Set<String> pending = roots;
        Map<String,String> parents = new HashMap<>();
        // Bound corrupt or unexpectedly deep ancestry; never infer a verified binding from an incomplete chain.
        for (int depth = 0; depth < 64 && !pending.isEmpty(); depth++) {
            var found = copyLineage.parents(accountId, ownerUserId, pending);
            Set<String> next = new HashSet<>();
            for (var entry : found.entrySet()) {
                if (!pending.contains(entry.getKey())) throw new IllegalStateException("Copy origin is outside the requested scope");
                parents.put(entry.getKey(),entry.getValue());
                if (ids.add(entry.getValue())) next.add(entry.getValue());
            }
            pending = next;
        }
        Set<String> unresolved = pending;
        ids.forEach(id -> candidates.computeIfAbsent(id, ignored -> new Candidates()));
        fullLaunchRepository.findAllByOwnerUserIdAndMetaAccountIdAndMetaCampaignIdIn(ownerUserId, accountId, ids)
                .forEach(request -> candidates.get(request.getMetaCampaignId()).add(request.getProductId(), request.getBrandId()));
        // Copy ancestors were proven to belong to this account when their origin was recorded.
        campaignLaunchRepository.findAllByOwnerUserIdAndMetaCampaignIdIn(ownerUserId, ids)
                .forEach(request -> candidates.get(request.getMetaCampaignId()).add(request.getProductId(), request.getBrandId()));
        Map<String, MetaCampaignBusinessBinding> result = new HashMap<>();
        for (String root : roots) {
            Candidates combined = new Candidates();
            Set<String> visited = new HashSet<>();
            String current = root;
            boolean cycle = false, incomplete = false;
            while (current != null) {
                if (!visited.add(current)) { cycle = true; break; }
                if (unresolved.contains(current)) { incomplete = true; break; }
                combined.merge(candidates.get(current));
                current = parents.get(current);
            }
            result.put(root,cycle
                    ? new MetaCampaignBusinessBinding(MetaCampaignBusinessBinding.Status.CONFLICT,null,null)
                    : incomplete ? MetaCampaignBusinessBinding.unmapped() : combined.binding());
        }
        return Map.copyOf(result);
    }

    private static class Candidates {
        private final Set<String> products = new HashSet<>();
        private final Set<String> brands = new HashSet<>();
        void merge(Candidates other) {
            products.addAll(other.products);
            brands.addAll(other.brands);
        }
        void add(String product, String brand) {
            if (product != null && !product.isBlank()) products.add(product.trim());
            if (brand != null && !brand.isBlank()) brands.add(brand.trim());
        }
        MetaCampaignBusinessBinding binding() {
            if (products.size() > 1 || brands.size() > 1) {
                return new MetaCampaignBusinessBinding(MetaCampaignBusinessBinding.Status.CONFLICT, null, null);
            }
            if (products.isEmpty() && brands.isEmpty()) return MetaCampaignBusinessBinding.unmapped();
            return new MetaCampaignBusinessBinding(MetaCampaignBusinessBinding.Status.VERIFIED,
                    products.stream().findFirst().orElse(null), brands.stream().findFirst().orElse(null));
        }
    }
}
