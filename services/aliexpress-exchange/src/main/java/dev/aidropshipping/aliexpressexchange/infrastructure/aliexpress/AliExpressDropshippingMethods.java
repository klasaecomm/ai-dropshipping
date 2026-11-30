package dev.aidropshipping.aliexpressexchange.infrastructure.aliexpress;

public final class AliExpressDropshippingMethods {

    public static final String PLACE_ORDER = "aliexpress.trade.buy.placeorder";
    public static final String DS_ORDER_CREATE = "aliexpress.ds.order.create";
    public static final String ORDER_DETAILS = "aliexpress.trade.ds.order.get";
    public static final String TRACKING_INFO = "aliexpress.logistics.ds.trackinginfo.query";
    public static final String PRODUCT_DETAILS = "aliexpress.ds.product.get";
    public static final String SHIPPING_OPTIONS = "aliexpress.logistics.buyer.freight.calculate";
    /** Terminy dostawy w dniach jak na stronie oferty — wyłącznie do wyboru dostawcy, zamówienia zostają na SHIPPING_OPTIONS. */
    public static final String DELIVERY_OPTIONS = "aliexpress.ds.freight.query";
    public static final String ADDRESS_TREE = "aliexpress.ds.address.get";

    private AliExpressDropshippingMethods() {
    }
}
