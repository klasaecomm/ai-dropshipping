package dev.aidropshipping.aliexpressexchange.infrastructure.persistence;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import java.math.BigDecimal;
import java.time.Instant;
import lombok.Getter;
import lombok.Setter;

@Entity
@Getter
@Setter
@Table(name = "product_aliexpress_shipping_options")
public class ProductShippingOptionEntity {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @Column(nullable = false)
    private Long sourceId;

    @Column(nullable = false)
    private String localProductId;

    @Column(nullable = false)
    private String aliExpressProductId;

    @Column(nullable = false)
    private String aliExpressSkuId;

    @Column(nullable = false, length = 2)
    private String countryIsoCode;

    @Column(nullable = false)
    private int quantity;

    @Column(nullable = false)
    private int optionOrder;

    @Column(nullable = false)
    private String serviceName;

    private String estimatedDeliveryTime;

    @Column(precision = 19, scale = 4)
    private BigDecimal freightAmount;

    @Column(length = 3)
    private String freightCurrency;

    private String errorCode;

    @Column(length = 1000)
    private String errorDescription;

    /* Koszt własny wariantu w chwili wyceny — powtórzony przy każdej opcji
       wysyłki, tak samo jak sourceId czy refreshedAt, bo tabela trzyma jeden
       wiersz na opcję, a nie na snapshot. */
    @Column(precision = 19, scale = 4)
    private BigDecimal unitCostAmount;

    @Column(length = 3)
    private String unitCostCurrency;

    @Column(nullable = false)
    private Instant refreshedAt;
}
