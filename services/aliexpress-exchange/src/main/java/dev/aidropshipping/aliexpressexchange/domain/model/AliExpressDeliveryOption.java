package dev.aidropshipping.aliexpressexchange.domain.model;

/**
 * Opcja dostawy z aliexpress.ds.freight.query: termin w dniach (min/max) i data jak na stronie oferty.
 * Stare aliexpress.logistics.buyer.freight.calculate przy wysyłce z magazynu AliExpress (Choice,
 * CAINIAO_FULFILLMENT_STD) podaje w estimated_delivery_time samo „90” zamiast terminu, a strona oferty
 * pokazuje np. „Dostawa w ciągu 7 dni”. Koszt zostawiamy w polach AliExpress (bez przeliczania jednostek).
 */
public record AliExpressDeliveryOption(
        String code,
        String company,
        Integer minDeliveryDays,
        Integer maxDeliveryDays,
        String deliveryDateDesc,
        String shippingFeeCent,
        String shippingFeeFormat,
        String shippingFeeCurrency,
        Boolean freeShipping,
        String shipFromCountry
) {

    public AliExpressDeliveryOption {
        if (code == null || code.isBlank()) {
            throw new IllegalArgumentException("AliExpress delivery option code is required");
        }
    }
}
