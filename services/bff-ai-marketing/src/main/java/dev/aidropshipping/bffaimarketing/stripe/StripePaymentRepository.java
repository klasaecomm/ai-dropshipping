package dev.aidropshipping.bffaimarketing.stripe;

import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;

interface StripePaymentRepository extends JpaRepository<StripePaymentEntity, UUID> {

    Optional<StripePaymentEntity> findByStripeSessionId(String stripeSessionId);

    Optional<StripePaymentEntity> findFirstByStoreOrderIdOrderByCreatedAtDesc(String storeOrderId);
}
