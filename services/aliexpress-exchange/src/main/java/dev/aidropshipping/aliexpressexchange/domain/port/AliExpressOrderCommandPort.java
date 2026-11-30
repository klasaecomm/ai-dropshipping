package dev.aidropshipping.aliexpressexchange.domain.port;

import java.util.Optional;
import dev.aidropshipping.aliexpressexchange.domain.model.PlacedAliExpressOrder;

public interface AliExpressOrderCommandPort {

    Optional<PlacedAliExpressOrder> findSucceeded(String externalOrderId, String requestFingerprint);

    Optional<PlacedAliExpressOrder> reserve(String externalOrderId, String requestFingerprint);

    void markSucceeded(String externalOrderId, String requestFingerprint, PlacedAliExpressOrder order);

    void markKnownRejected(String externalOrderId, String requestFingerprint, RuntimeException rejection);

    void markUnknown(String externalOrderId, String requestFingerprint, RuntimeException failure);
}
