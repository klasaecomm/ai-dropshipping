package dev.aidropshipping.aliexpressexchange.infrastructure.aliexpress.sandbox;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.List;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.ActiveProfiles;
import dev.aidropshipping.aliexpressexchange.domain.model.AliExpressOrderItem;
import dev.aidropshipping.aliexpressexchange.domain.model.AliExpressOrderRequest;
import dev.aidropshipping.aliexpressexchange.domain.model.AliExpressProductId;
import dev.aidropshipping.aliexpressexchange.domain.model.AliExpressSkuId;
import dev.aidropshipping.aliexpressexchange.domain.model.CustomerShippingAddress;
import dev.aidropshipping.aliexpressexchange.domain.port.AliExpressDropshippingPort;

@SpringBootTest(properties = {
        "spring.datasource.url=jdbc:h2:mem:aliexpress_exchange_sandbox_profile_test;MODE=PostgreSQL;DATABASE_TO_LOWER=TRUE;DEFAULT_NULL_ORDERING=HIGH"
})
@ActiveProfiles("sandbox")
class SandboxProfileContextTest {

    @Autowired
    private AliExpressDropshippingPort aliExpressDropshippingPort;

    @Test
    void usesSandboxAliExpressPortWhenSandboxProfileIsActive() {
        var placedOrder = aliExpressDropshippingPort.placeOrder(new AliExpressOrderRequest(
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
                        1,
                        "AliExpress Standard Shipping"
                ))
        ));

        assertThat(placedOrder.aliExpressOrderId()).startsWith("SANDBOX-AE-");
    }
}
