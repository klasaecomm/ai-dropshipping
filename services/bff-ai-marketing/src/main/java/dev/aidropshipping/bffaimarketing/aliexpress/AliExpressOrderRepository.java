package dev.aidropshipping.bffaimarketing.aliexpress;

import java.time.Instant;
import java.util.List;
import java.util.UUID;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;

interface AliExpressOrderRepository extends JpaRepository<AliExpressOrderEntity, UUID> {

    List<AliExpressOrderEntity> findByExternalOrderIdOrderByCreatedAtDesc(String externalOrderId);

    List<AliExpressOrderEntity> findByAliExpressOrderId(String aliExpressOrderId);

    List<AliExpressOrderEntity> findByLocalProductIdOrderByCreatedAtDesc(String localProductId, Pageable pageable);

    List<AliExpressOrderEntity> findByLocalProductIdAndStatusOrderByCreatedAtDesc(
            String localProductId,
            String status,
            Pageable pageable
    );

    List<AliExpressOrderEntity> findByLocalProductIdAndCreatedAtLessThanOrderByCreatedAtDesc(
            String localProductId,
            Instant cursor,
            Pageable pageable
    );

    List<AliExpressOrderEntity> findByLocalProductIdAndStatusAndCreatedAtLessThanOrderByCreatedAtDesc(
            String localProductId,
            String status,
            Instant cursor,
            Pageable pageable
    );
}
