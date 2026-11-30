package dev.aidropshipping.aliexpressexchange.infrastructure.aliexpress.sandbox;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.util.List;
import org.junit.jupiter.api.Test;
import dev.aidropshipping.aliexpressexchange.domain.model.AliExpressOrderItem;
import dev.aidropshipping.aliexpressexchange.domain.model.AliExpressOrderRequest;
import dev.aidropshipping.aliexpressexchange.domain.model.AliExpressOrderStatus;
import dev.aidropshipping.aliexpressexchange.domain.model.AliExpressProductId;
import dev.aidropshipping.aliexpressexchange.domain.model.AliExpressSkuId;
import dev.aidropshipping.aliexpressexchange.domain.model.CustomerShippingAddress;
import dev.aidropshipping.aliexpressexchange.domain.model.PlacedAliExpressOrder;
import dev.aidropshipping.aliexpressexchange.domain.model.ShipmentTracking;

class SandboxAliExpressDropshippingAdapterTest {

    private final ObjectMapper objectMapper = new ObjectMapper();

    @Test
    void simulatesPlaceOrderStatusAndTrackingWithAliExpressLikeJson() throws Exception {
        SandboxAliExpressDropshippingAdapter adapter = new SandboxAliExpressDropshippingAdapter(
                new AliExpressSandboxProperties(
                        "SANDBOX-AE",
                        "LP-SANDBOX",
                        "WAIT_SELLER_SEND_GOODS",
                        "ACCEPTED_BY_CARRIER"
                )
        );

        PlacedAliExpressOrder placedOrder = adapter.placeOrder(orderRequest());
        AliExpressOrderStatus status = adapter.getOrderStatus(placedOrder.aliExpressOrderId());
        ShipmentTracking tracking = adapter.getTracking(placedOrder.aliExpressOrderId());

        assertThat(placedOrder.aliExpressOrderId()).startsWith("SANDBOX-AE-");
        JsonNode placeOrderJson = objectMapper.readTree(placedOrder.rawResponse());
        assertThat(placeOrderJson.findValue("method").asText()).isEqualTo("aliexpress.trade.buy.placeorder");
        assertThat(placeOrderJson.findValue("number").get(0).asText()).isEqualTo(placedOrder.aliExpressOrderId());
        assertThat(placeOrderJson.findValue("out_order_id").asText()).isEqualTo("store-order-1");

        assertThat(status.status()).isEqualTo("WAIT_SELLER_SEND_GOODS");
        JsonNode statusJson = objectMapper.readTree(status.rawResponse());
        assertThat(statusJson.findValue("method").asText()).isEqualTo("aliexpress.trade.ds.order.get");
        assertThat(statusJson.findValue("logistics_no").asText()).startsWith("LP-SANDBOX");

        assertThat(tracking.trackingNumber()).startsWith("LP-SANDBOX");
        assertThat(tracking.statusDescription()).isEqualTo("ACCEPTED_BY_CARRIER");
        JsonNode trackingJson = objectMapper.readTree(tracking.rawResponse());
        assertThat(trackingJson.findValue("method").asText()).isEqualTo("aliexpress.logistics.ds.trackinginfo.query");
        assertThat(trackingJson.findValue("out_ref").asText()).isEqualTo(placedOrder.aliExpressOrderId());
        assertThat(trackingJson.findValue("service_name").asText()).isEqualTo("AliExpress Standard Shipping");
        assertThat(trackingJson.findValue("to_area").asText()).isEqualTo("PL");
    }

    private AliExpressOrderRequest orderRequest() {
        return new AliExpressOrderRequest(
                "store-order-1",
                new CustomerShippingAddress(
                        "Jan Kowalski",
                        "+48123123123",
                        "jan@example.com",
                        "PL",
                        "Mazowieckie",
                        "Warszawa",
                        "Prosta 1",
                        "",
                        "00-001"
                ),
                List.of(new AliExpressOrderItem(
                        new AliExpressProductId("100500123"),
                        new AliExpressSkuId("200300456"),
                        2,
                        "AliExpress Standard Shipping"
                ))
        );
    }
}
