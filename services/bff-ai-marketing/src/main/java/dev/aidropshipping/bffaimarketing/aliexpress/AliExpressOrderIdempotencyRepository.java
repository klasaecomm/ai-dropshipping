package dev.aidropshipping.bffaimarketing.aliexpress;

import java.util.Optional;
import org.springframework.data.jpa.repository.JpaRepository;

interface AliExpressOrderIdempotencyRepository extends JpaRepository<AliExpressOrderIdempotencyEntity, String> {

    Optional<AliExpressOrderIdempotencyEntity> findByExternalOrderId(String externalOrderId);
}
