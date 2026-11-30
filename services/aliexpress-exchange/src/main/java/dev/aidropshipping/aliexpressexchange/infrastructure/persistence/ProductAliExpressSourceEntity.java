package dev.aidropshipping.aliexpressexchange.infrastructure.persistence;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import lombok.AccessLevel;
import lombok.Getter;
import lombok.NoArgsConstructor;
import lombok.Setter;
import dev.aidropshipping.aliexpressexchange.domain.model.AliExpressSourceType;

@Entity
@Table(name = "product_aliexpress_sources")
@Getter
@Setter
@NoArgsConstructor(access = AccessLevel.PROTECTED)
public class ProductAliExpressSourceEntity {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @Column(nullable = false)
    private String localProductId;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false)
    private AliExpressSourceType sourceType;

    @Column(nullable = false)
    private int priority;

    @Column(nullable = false)
    private String aliExpressProductId;

    @Column(nullable = false)
    private String aliExpressSkuId;

    private String logisticsServiceName;

    @Column(nullable = false)
    private boolean enabled = true;

    @Column(length = 2000)
    private String notes;
}
