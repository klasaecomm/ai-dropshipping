package dev.aidropshipping.aliexpressexchange.domain.port;

import java.util.List;
import dev.aidropshipping.aliexpressexchange.domain.model.AliExpressDeliveryOption;
import dev.aidropshipping.aliexpressexchange.domain.model.AliExpressAddressNode;
import dev.aidropshipping.aliexpressexchange.domain.model.AliExpressOrderRequest;
import dev.aidropshipping.aliexpressexchange.domain.model.AliExpressOrderStatus;
import dev.aidropshipping.aliexpressexchange.domain.model.AliExpressProductId;
import dev.aidropshipping.aliexpressexchange.domain.model.AliExpressShippingOption;
import dev.aidropshipping.aliexpressexchange.domain.model.AliExpressSkuId;
import dev.aidropshipping.aliexpressexchange.domain.model.AliExpressSkuVariant;
import dev.aidropshipping.aliexpressexchange.domain.model.PlacedAliExpressOrder;
import dev.aidropshipping.aliexpressexchange.domain.model.ShipmentTracking;

public interface AliExpressDropshippingPort {

    PlacedAliExpressOrder placeOrder(AliExpressOrderRequest orderRequest);

    AliExpressOrderStatus getOrderStatus(String aliExpressOrderId);

    ShipmentTracking getTracking(String aliExpressOrderId);

    /** Destination from the persisted order address, when the provider omits it. */
    default ShipmentTracking getTracking(String aliExpressOrderId, String countryIsoCode) {
        return getTracking(aliExpressOrderId);
    }

    void validateProductSource(AliExpressProductId productId, AliExpressSkuId skuId);

    List<AliExpressSkuVariant> getProductVariants(AliExpressProductId productId);

    /**
     * Warianty z ceną i dostępnością dla kraju dostawy klienta (ship_to_country). Profil, który nie umie wycenić innego kraju,
     * odmawia jawnie — nigdy nie zwraca cicho danych dla PL pod etykietą innego kraju.
     */
    default List<AliExpressSkuVariant> getProductVariants(AliExpressProductId productId, String shipToCountryIsoCode) {
        if (!"PL".equals(shipToCountryIsoCode)) {
            throw new UnsupportedOperationException("This profile cannot price variants for the requested destination");
        }
        return getProductVariants(productId);
    }

    default dev.aidropshipping.aliexpressexchange.domain.model.AliExpressProductDetails getProductDetails(AliExpressProductId productId) {
        throw new UnsupportedOperationException("Product source details are unavailable in this provider profile");
    }

    /**
     * Wycena wysyłki dla konkretnego wariantu produktu.
     *
     * <p>{@code skuId} nie jest opcjonalny: AliExpress odrzuca zapytanie o freight
     * bez wskazania wariantu komunikatem {@code skuId is need}, bo cena wysyłki
     * zależy od wagi i gabarytu SKU, a nie od samego listingu.
     */
    List<AliExpressShippingOption> getShippingOptions(
            AliExpressProductId productId,
            AliExpressSkuId skuId,
            int quantity,
            String countryIsoCode
    );

    default List<AliExpressShippingOption> getShippingOptions(AliExpressProductId productId,
            AliExpressSkuId skuId, int quantity, String countryIsoCode, String shipFromCountryIsoCode) {
        if (!"CN".equals(shipFromCountryIsoCode)) throw new UnsupportedOperationException("This profile cannot quote the requested origin");
        return getShippingOptions(productId,skuId,quantity,countryIsoCode);
    }

    /**
     * Terminy dostawy SKU do kraju klienta w dniach, jak na stronie oferty (aliexpress.ds.freight.query).
     * Tylko do wyboru dostawcy w panelu; składanie zamówień nadal korzysta z getShippingOptions.
     */
    default List<AliExpressDeliveryOption> getDeliveryOptions(AliExpressProductId productId,
            AliExpressSkuId skuId, int quantity, String countryIsoCode) {
        throw new UnsupportedOperationException("This profile cannot query AliExpress delivery options");
    }

    List<AliExpressAddressNode> getAddressProvinces(String countryIsoCode);

    List<AliExpressAddressNode> getAddressCities(String countryIsoCode, String provinceId);
}
