package dev.aidropshipping.bffaimarketing.aliexpress;

import java.util.List;
import java.util.Map;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.core.ParameterizedTypeReference;
import org.springframework.stereotype.Service;

@Service
@RequiredArgsConstructor
@Slf4j
public class AliExpressFulfillmentService {

    private static final String SYSTEM_AUTHORIZATION = "Bearer stripe-webhook";
    private static final ParameterizedTypeReference<Map<String, Object>> MAP_RESPONSE =
            new ParameterizedTypeReference<>() {
            };

    private final AliExpressOrderReadModelService orderReadModelService;
    private final AliExpressExchangeClient client;

    public Map<String, Object> placePaidStoreOrder(FulfillmentRequest request) {
        long startedAt = System.nanoTime();
        log.info(
                "stripe_flow stage=fulfillment_adapter_submit_started externalOrderId={} localProductId={} quantity={} sourcePreference={} sourceId={} logisticsServiceName={}",
                request.externalOrderId(),
                request.localProductId(),
                request.quantity(),
                request.sourcePreference(),
                request.sourceId(),
                request.logisticsServiceName()
        );
        AliExpressBffController.PlaceOrderRequest placeOrderRequest = new AliExpressBffController.PlaceOrderRequest(
                request.externalOrderId(),
                request.idempotencyKey(),
                new AliExpressBffController.CustomerShippingAddressRequest(
                        request.shippingAddress().fullName(),
                        request.shippingAddress().phoneNumber(),
                        request.shippingAddress().email(),
                        request.shippingAddress().countryIsoCode(),
                        request.shippingAddress().province(),
                        request.shippingAddress().city(),
                        request.shippingAddress().addressLine1(),
                        request.shippingAddress().addressLine2(),
                        request.shippingAddress().zipCode()
                ),
                List.of(new AliExpressBffController.OrderLineRequest(
                        request.localProductId(),
                        request.quantity(),
                        request.sourcePreference(),
                        request.sourceId()
                )),
                request.logisticsServiceName()
        );
        Map<String, Object> response = orderReadModelService.placeOrder(
                SYSTEM_AUTHORIZATION,
                request.idempotencyKey(),
                placeOrderRequest
        );
        log.info(
                "stripe_flow stage=fulfillment_adapter_submit_completed externalOrderId={} localProductId={} aliExpressOrderId={} aliExpressStatus={} durationMs={}",
                request.externalOrderId(),
                request.localProductId(),
                response.get("aliExpressOrderId"),
                response.get("status"),
                (System.nanoTime() - startedAt) / 1_000_000
        );
        return response;
    }

    public Map<String, Object> getOrderStatus(String aliExpressOrderId) {
        long startedAt = System.nanoTime();
        log.info(
                "stripe_flow stage=fulfillment_adapter_status_started aliExpressOrderId={}",
                aliExpressOrderId
        );
        Map<String, Object> response = client.get(
                SYSTEM_AUTHORIZATION,
                "/api/aliexpress/orders/%s/status".formatted(aliExpressOrderId),
                MAP_RESPONSE
        );
        log.info(
                "stripe_flow stage=fulfillment_adapter_status_completed aliExpressOrderId={} aliExpressStatus={} durationMs={}",
                aliExpressOrderId,
                response.get("status"),
                (System.nanoTime() - startedAt) / 1_000_000
        );
        return response;
    }

    public record FulfillmentRequest(
            String externalOrderId,
            String idempotencyKey,
            ShippingAddress shippingAddress,
            String localProductId,
            int quantity,
            String sourcePreference,
            Long sourceId,
            String logisticsServiceName
    ) {
    }

    public record ShippingAddress(
            String fullName,
            String phoneNumber,
            String email,
            String countryIsoCode,
            String province,
            String city,
            String addressLine1,
            String addressLine2,
            String zipCode
    ) {
    }
}
