package dev.aidropshipping.metaadsexchange.meta.application;

import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaCampaignLaunchRequestEntity;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaCampaignLaunchRequestRepository;

import java.util.UUID;

@Service
@RequiredArgsConstructor
public class MetaCampaignLaunchRequestQueryService {

    private final MetaCampaignLaunchRequestRepository repository;

    public MetaCampaignLaunchRequestEntity get(UUID requestId, String ownerUserId) {
        return repository.findByIdAndOwnerUserId(requestId, ownerUserId)
                .orElseThrow(() -> new MetaCampaignLaunchRequestNotFoundException(requestId));
    }
}
