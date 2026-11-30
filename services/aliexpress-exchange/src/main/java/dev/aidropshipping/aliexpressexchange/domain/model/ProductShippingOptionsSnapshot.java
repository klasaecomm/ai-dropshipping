package dev.aidropshipping.aliexpressexchange.domain.model;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.List;

public record ProductShippingOptionsSnapshot(
        Long sourceId,
        LocalProductId localProductId,
        AliExpressProductId aliExpressProductId,
        AliExpressSkuId aliExpressSkuId,
        String countryIsoCode,
        int quantity,
        Instant refreshedAt,
        List<AliExpressShippingOption> options,
        /* Koszt własny wariantu w chwili wyceny. Leży tu, a nie w osobnym
           bycie, bo sklep potrzebuje obu liczb naraz i dla tego samego źródła —
           osobny cykl odświeżania znaczyłby, że próg opłacalności potrafi się
           policzyć z ceny z wczoraj i wysyłki z dziś. Może być puste, gdy
           dostawca nie podał ceny; wtedy sklep spada na wartość z karty
           produktu. */
        BigDecimal unitCostAmount,
        String unitCostCurrency
) {

    public ProductShippingOptionsSnapshot {
        if (sourceId == null) {
            throw new IllegalArgumentException("Source id is required");
        }
        if (localProductId == null) {
            throw new IllegalArgumentException("Local product id is required");
        }
        if (aliExpressProductId == null) {
            throw new IllegalArgumentException("AliExpress product id is required");
        }
        if (aliExpressSkuId == null) {
            throw new IllegalArgumentException("AliExpress SKU id is required");
        }
        if (countryIsoCode == null || countryIsoCode.isBlank()) {
            throw new IllegalArgumentException("Country ISO code is required");
        }
        if (quantity <= 0) {
            throw new IllegalArgumentException("Quantity must be greater than zero");
        }
        if (refreshedAt == null) {
            throw new IllegalArgumentException("Refresh timestamp is required");
        }
        options = List.copyOf(options == null ? List.of() : options);
    }

    public AliExpressShippingOption defaultOption() {
        return options.stream()
                .filter(option -> option.errorCode() == null || option.errorCode().isBlank() || "0".equals(option.errorCode()))
                .findFirst()
                .orElse(null);
    }
}
