package dev.aidropshipping.aliexpressexchange.api;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import dev.aidropshipping.aliexpressexchange.infrastructure.aliexpress.AliExpressApiException;
import dev.aidropshipping.aliexpressexchange.infrastructure.aliexpress.AliExpressDeliveryAddressRejectedException;

class AliExpressApiExceptionHandlerTest {

    private final AliExpressApiExceptionHandler handler = new AliExpressApiExceptionHandler();

    @Test
    void returnsCorrectableFieldsWhenAliExpressRejectsDeliveryAddress() {
        Map<String, Object> response = handler.handleDeliveryAddressRejected(
                new AliExpressDeliveryAddressRejectedException(
                        "AliExpress place order rejected request: B_DROPSHIPPER_DELIVERY_ADDRESS_VALIDATE_FAIL"
                )
        );

        assertThat(response)
                .containsEntry("status", "ALIEXPRESS_ADDRESS_REJECTED")
                .containsEntry("retryable", true)
                .containsKey("correlationId");
        @SuppressWarnings("unchecked")
        List<Map<String, Object>> fields = (List<Map<String, Object>>) response.get("fields");
        assertThat(fields)
                .extracting(item -> String.valueOf(item.get("field")))
                .contains(
                        "shippingAddress.countryIsoCode",
                        "shippingAddress.province",
                        "shippingAddress.city",
                        "shippingAddress.addressLine1",
                        "shippingAddress.zipCode",
                        "shippingAddress.phoneNumber"
                );
    }

    @Test
    void keepsOtherAliExpressFailuresGeneric() {
        Map<String, Object> response = handler.handleAliExpressApi(
                new AliExpressApiException("AliExpress API rejected request: SKU_NOT_EXIST")
        );

        assertThat(response)
                .containsEntry("status", "ALIEXPRESS_UPSTREAM_ERROR")
                .doesNotContainKey("fields");
    }
}
