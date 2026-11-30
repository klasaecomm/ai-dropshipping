package dev.aidropshipping.bffaimarketing.stripe;

import java.util.Optional;
import java.util.Collection;
import java.util.List;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;

interface StripeFulfillmentJobRepository extends JpaRepository<StripeFulfillmentJobEntity, UUID> {

    Optional<StripeFulfillmentJobEntity> findByStripeSessionId(String stripeSessionId);

    Optional<StripeFulfillmentJobEntity> findFirstByStoreOrderIdOrderByCreatedAtDesc(String storeOrderId);

    List<StripeFulfillmentJobEntity> findTop50ByStatusInOrderByUpdatedAtAsc(Collection<String> statuses);
}
