package dev.aidropshipping.bffaimarketing.aliexpress;

import java.util.List;
import java.util.UUID;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;

interface AliExpressProductFulfillmentEventRepository
        extends JpaRepository<AliExpressProductFulfillmentEventEntity, UUID> {

    List<AliExpressProductFulfillmentEventEntity> findAllByLocalProductIdOrderByCreatedAtDesc(
            String localProductId,
            Pageable pageable
    );
}
