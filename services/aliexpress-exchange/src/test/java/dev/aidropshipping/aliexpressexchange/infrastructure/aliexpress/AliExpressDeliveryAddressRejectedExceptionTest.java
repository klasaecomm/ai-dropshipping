package dev.aidropshipping.aliexpressexchange.infrastructure.aliexpress;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Test;

class AliExpressDeliveryAddressRejectedExceptionTest {

    @Test
    void recognizesAliExpressDeliveryAddressValidationCode() {
        assertThat(AliExpressDeliveryAddressRejectedException.matches(
                "B_DROPSHIPPER_DELIVERY_ADDRESS_VALIDATE_FAIL (requestId=123)"
        )).isTrue();
        assertThat(AliExpressDeliveryAddressRejectedException.matches("SKU_NOT_EXIST")).isFalse();
    }
}
