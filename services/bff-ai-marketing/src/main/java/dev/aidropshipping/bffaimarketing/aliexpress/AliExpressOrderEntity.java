package dev.aidropshipping.bffaimarketing.aliexpress;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import java.math.BigDecimal;
import java.time.Instant;
import java.util.UUID;
import lombok.Getter;
import lombok.NoArgsConstructor;
import lombok.Setter;

@Getter
@Setter
@NoArgsConstructor
@Entity
@Table(name = "aliexpress_order_snapshots")
class AliExpressOrderEntity {

    @Id
    private UUID id;

    @Column(name = "ali_express_order_id", nullable = false, length = 128)
    private String aliExpressOrderId;

    @Column(name = "external_order_id", length = 128)
    private String externalOrderId;

    @Column(name = "local_product_id", nullable = false, length = 128)
    private String localProductId;

    @Column(nullable = false)
    private int quantity;

    @Column(length = 128)
    private String status;

    @Column(name = "status_updated_at")
    private Instant statusUpdatedAt;

    @Column(name = "tracking_number")
    private String trackingNumber;

    @Column(name = "tracking_status_description")
    private String trackingStatusDescription;

    @Column(name = "tracking_updated_at")
    private Instant trackingUpdatedAt;

    @Column(name = "shipping_full_name", nullable = false, length = 120)
    private String shippingFullName;

    @Column(name = "shipping_phone_number", nullable = false, length = 32)
    private String shippingPhoneNumber;

    @Column(name = "shipping_email", length = 254)
    private String shippingEmail;

    @Column(name = "shipping_country_iso_code", nullable = false, length = 2)
    private String shippingCountryIsoCode;

    @Column(name = "shipping_province", length = 120)
    private String shippingProvince;

    @Column(name = "shipping_city", nullable = false, length = 120)
    private String shippingCity;

    @Column(name = "shipping_address_line1", nullable = false)
    private String shippingAddressLine1;

    @Column(name = "shipping_address_line2")
    private String shippingAddressLine2;

    @Column(name = "shipping_zip_code", nullable = false, length = 32)
    private String shippingZipCode;

    @Column(name = "logistics_service_name", length = 128)
    private String logisticsServiceName;

    @Column(name = "created_at", nullable = false)
    private Instant createdAt;

    @Column(name = "updated_at", nullable = false)
    private Instant updatedAt;

    @Column(name = "total_amount_value", precision = 19, scale = 4)
    private BigDecimal totalAmountValue;

    @Column(name = "total_amount_currency", length = 3)
    private String totalAmountCurrency;

    @Column(name = "raw_place_order_response", columnDefinition = "text")
    private String rawPlaceOrderResponse;

    @Column(name = "raw_status_response", columnDefinition = "text")
    private String rawStatusResponse;

    @Column(name = "raw_tracking_response", columnDefinition = "text")
    private String rawTrackingResponse;
}
