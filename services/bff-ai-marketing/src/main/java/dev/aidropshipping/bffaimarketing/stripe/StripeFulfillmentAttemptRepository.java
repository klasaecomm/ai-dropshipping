package dev.aidropshipping.bffaimarketing.stripe;

import java.util.List;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;

interface StripeFulfillmentAttemptRepository extends JpaRepository<StripeFulfillmentAttemptEntity, UUID> {

    long countByFulfillmentJobId(UUID fulfillmentJobId);

    List<StripeFulfillmentAttemptEntity> findAllByFulfillmentJobIdOrderByAttemptNumber(UUID fulfillmentJobId);
}
