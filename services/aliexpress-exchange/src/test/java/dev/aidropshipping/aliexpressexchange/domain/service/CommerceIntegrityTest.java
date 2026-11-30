package dev.aidropshipping.aliexpressexchange.domain.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.List;
import java.util.Optional;
import org.junit.jupiter.api.Test;
import dev.aidropshipping.aliexpressexchange.domain.model.*;
import dev.aidropshipping.aliexpressexchange.domain.port.*;

class CommerceIntegrityTest {
    final LocalProductId product = new LocalProductId("commerce-fixture");
    final ProductSourcingStrategyRepository sources = mock(ProductSourcingStrategyRepository.class);
    final ProductShippingOptionsRepository shipping = mock(ProductShippingOptionsRepository.class);
    final AliExpressDropshippingPort provider = mock(AliExpressDropshippingPort.class);
    final AliExpressOrderCommandPort commands = mock(AliExpressOrderCommandPort.class);
    final DropshippingFulfillmentService service = new DropshippingFulfillmentService(sources, provider, commands, shipping, ignored -> {});

    @Test
    void cheapFreightCannotAuthorizeAMoreExpensiveProduct() {
        configureFallback("10", "1000", "USD", "USD", "5", "0", Instant.now());
        assertThatThrownBy(() -> service.placeAliExpressOrder(order())).isInstanceOf(AliExpressSourceRejectedException.class);
        verify(provider, times(1)).placeOrder(any());
    }

    @Test
    void comparesWholeOrderCostIncludingQuantity() {
        configureFallback("10", "11", "USD", "USD", "5", "4", Instant.now());
        assertThatThrownBy(() -> service.placeAliExpressOrder(order())).isInstanceOf(AliExpressSourceRejectedException.class);
        verify(provider, times(1)).placeOrder(any());
    }

    @Test
    void acceptsCheaperTotalWhenCostsShareCurrency() {
        configureFallback("10", "8", "USD", "USD", "5", "7", Instant.now());
        assertThat(service.placeAliExpressOrder(order()).aliExpressOrderId()).isEqualTo("supplier-order");
        verify(provider, times(2)).placeOrder(any());
    }

    @Test
    void refusesUnknownOrIncomparableProductPrice() {
        configureFallback("10", null, "USD", "USD", "5", "0", Instant.now());
        assertThatThrownBy(() -> service.placeAliExpressOrder(order())).isInstanceOf(AliExpressSourceRejectedException.class);
        verify(provider, times(1)).placeOrder(any());
    }

    @Test
    void refusesDifferentProductCurrenciesWithoutExchangeRate() {
        configureFallback("10", "1", "USD", "EUR", "5", "0", Instant.now());
        assertThatThrownBy(() -> service.placeAliExpressOrder(order())).isInstanceOf(AliExpressSourceRejectedException.class);
        verify(provider, times(1)).placeOrder(any());
    }

    @Test
    void refusesAnExpiredQuoteForFinancialFallback() {
        configureFallback("10", "1", "USD", "USD", "5", "0", Instant.now().minusSeconds(25 * 3600));
        assertThatThrownBy(() -> service.placeAliExpressOrder(order())).isInstanceOf(AliExpressSourceRejectedException.class);
        verify(provider, times(1)).placeOrder(any());
    }

    @Test
    void changedSkuDoesNotReuseOldFreightOrPrice() {
        AliExpressSourceCandidate changed = source(1L, "999");
        when(sources.findSource(product, 1L)).thenReturn(Optional.of(changed));
        when(shipping.findLatest(1L,"PL",2)).thenReturn(Optional.of(snapshot(1L,"10","USD","5",Instant.now())));
        when(provider.getShippingOptions(changed.aliExpressProductId(),changed.aliExpressSkuId(),2,"PL"))
                .thenReturn(List.of(new AliExpressShippingOption("POST",null,new BigDecimal("17"),"USD","0",null)));
        when(provider.getProductVariants(changed.aliExpressProductId())).thenReturn(List.of());
        when(shipping.save(any())).thenAnswer(call -> call.getArgument(0));
        ProductShippingOptionsSnapshot fresh = service.getCachedShippingOptions(product,1L,"PL",2);
        assertThat(fresh.aliExpressSkuId()).isEqualTo(changed.aliExpressSkuId());
        assertThat(fresh.options().getFirst().freightAmount()).isEqualByComparingTo("17");
        assertThat(fresh.unitCostAmount()).isNull();
        verify(provider).getShippingOptions(changed.aliExpressProductId(),changed.aliExpressSkuId(),2,"PL");
    }

    void configureFallback(String primaryPrice,String backupPrice,String primaryCurrency,String backupCurrency,String primaryFreight,String backupFreight,Instant quotedAt) {
        AliExpressSourceCandidate primary=source(1L,"101"), backup=source(2L,"102");
        when(sources.findByLocalProductId(product)).thenReturn(Optional.of(new ProductSourcingStrategy(product,List.of(primary,backup))));
        when(sources.findSource(product,1L)).thenReturn(Optional.of(primary));
        when(sources.findSource(product,2L)).thenReturn(Optional.of(backup));
        when(shipping.findLatest(1L,"PL",2)).thenReturn(Optional.of(snapshot(1L,primaryPrice,primaryCurrency,primaryFreight,quotedAt)));
        when(shipping.findLatest(2L,"PL",2)).thenReturn(Optional.of(snapshot(2L,backupPrice,backupCurrency,backupFreight,quotedAt)));
        when(commands.reserve(any(),any())).thenReturn(Optional.empty());
        when(provider.placeOrder(any())).thenThrow(new AliExpressSourceRejectedException("SKU rejected", null))
                .thenReturn(new PlacedAliExpressOrder("supplier-order","{}"));
    }
    ProductShippingOptionsSnapshot snapshot(long id,String unitCost,String unitCurrency,String freight,Instant at) {
        return new ProductShippingOptionsSnapshot(id,product,new AliExpressProductId("100500"+id),new AliExpressSkuId("10"+id),"PL",2,at,
                List.of(new AliExpressShippingOption("POST",null,new BigDecimal(freight),"USD","0",null)),
                unitCost == null ? null : new BigDecimal(unitCost),unitCurrency);
    }
    AliExpressSourceCandidate source(Long id,String sku) {
        return new AliExpressSourceCandidate(id,product,id==1L ? AliExpressSourceType.PRIMARY : AliExpressSourceType.BACKUP,
                id.intValue(),new AliExpressProductId("100500"+id),new AliExpressSkuId(sku),"POST",true,null);
    }
    DropshippingOrder order() {
        return new DropshippingOrder("commerce-order",new CustomerShippingAddress("Test Buyer","+48111222333","buyer@example.test","PL","Pomorskie","Gdansk","Test 1",null,"80-001"),
                List.of(new DropshippingOrderLine(product,2,AliExpressSourcePreference.ALLOW_BACKUP,null)),null);
    }
}
