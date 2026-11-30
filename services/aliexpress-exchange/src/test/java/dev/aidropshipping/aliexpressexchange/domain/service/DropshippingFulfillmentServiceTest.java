package dev.aidropshipping.aliexpressexchange.domain.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.math.BigDecimal;
import java.util.HashMap;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import org.junit.jupiter.api.Test;
import dev.aidropshipping.aliexpressexchange.domain.model.AliExpressOrderRequest;
import dev.aidropshipping.aliexpressexchange.domain.model.AliExpressOrderConflictException;
import dev.aidropshipping.aliexpressexchange.domain.model.AliExpressProductId;
import dev.aidropshipping.aliexpressexchange.domain.model.AliExpressShippingOption;
import dev.aidropshipping.aliexpressexchange.domain.model.AliExpressSkuId;
import dev.aidropshipping.aliexpressexchange.domain.model.AliExpressSourceCandidate;
import dev.aidropshipping.aliexpressexchange.domain.model.AliExpressSourceType;
import dev.aidropshipping.aliexpressexchange.domain.model.AliExpressSourceRejectedException;
import dev.aidropshipping.aliexpressexchange.domain.model.CustomerShippingAddress;
import dev.aidropshipping.aliexpressexchange.domain.model.DropshippingOrder;
import dev.aidropshipping.aliexpressexchange.domain.model.DropshippingOrderLine;
import dev.aidropshipping.aliexpressexchange.domain.model.LocalProductId;
import dev.aidropshipping.aliexpressexchange.domain.model.PlacedAliExpressOrder;
import dev.aidropshipping.aliexpressexchange.domain.model.ProductAliExpressMapping;
import dev.aidropshipping.aliexpressexchange.domain.model.ProductShippingOptionsSnapshot;
import dev.aidropshipping.aliexpressexchange.domain.model.ProductSourcingStrategy;
import dev.aidropshipping.aliexpressexchange.domain.port.AliExpressDropshippingPort;
import dev.aidropshipping.aliexpressexchange.domain.port.AliExpressOrderCommandPort;
import dev.aidropshipping.aliexpressexchange.domain.port.ProductShippingOptionsRepository;
import dev.aidropshipping.aliexpressexchange.domain.port.ProductSourcingStrategyRepository;
import dev.aidropshipping.aliexpressexchange.productcatalog.ProductCatalogValidationException;

class DropshippingFulfillmentServiceTest {

    @Test
    void mapsLocalProductToAliExpressProductBeforePlacingOrder() {
        InMemorySourcingStrategyRepository mappings = new InMemorySourcingStrategyRepository();
        CapturingAliExpressPort aliExpressPort = new CapturingAliExpressPort();
        DropshippingFulfillmentService service = service(mappings, aliExpressPort);
        service.mapProductToAliExpress(new ProductAliExpressMapping(
                new LocalProductId("shop-product-1"),
                new AliExpressProductId("100500123"),
                new AliExpressSkuId("200300456")
        ));

        PlacedAliExpressOrder placedOrder = service.placeAliExpressOrder(order());

        assertThat(placedOrder.aliExpressOrderId()).isEqualTo("ae-order-1");
        assertThat(aliExpressPort.capturedRequest.externalOrderId()).isEqualTo("00000000-0000-0000-0000-000000000001");
        assertThat(aliExpressPort.capturedRequest.shippingAddress().fullName()).isEqualTo("Jan Kowalski");
        assertThat(aliExpressPort.capturedRequest.items()).singleElement().satisfies(item -> {
            assertThat(item.productId().value()).isEqualTo("100500123");
            assertThat(item.skuId().value()).isEqualTo("200300456");
            assertThat(item.quantity()).isEqualTo(2);
            assertThat(item.logisticsServiceName()).isEqualTo("AliExpress Standard Shipping");
        });
    }

    @Test
    void preservesCallerExternalOrderIdForAliExpressIdempotency() {
        InMemorySourcingStrategyRepository mappings = new InMemorySourcingStrategyRepository();
        CapturingAliExpressPort aliExpressPort = new CapturingAliExpressPort();
        DropshippingFulfillmentService service = service(mappings, aliExpressPort);
        service.mapProductToAliExpress(new ProductAliExpressMapping(
                new LocalProductId("shop-product-1"),
                new AliExpressProductId("100500123"),
                new AliExpressSkuId("200300456")
        ));
        DropshippingOrder generatedOrder = order();

        service.placeAliExpressOrder(new DropshippingOrder(
                "STORE-checkout-123",
                generatedOrder.shippingAddress(),
                generatedOrder.lines(),
                generatedOrder.logisticsServiceName()
        ));

        assertThat(aliExpressPort.capturedRequest.externalOrderId()).isEqualTo("STORE-checkout-123");
    }

    @Test
    void replaysPersistedCommandWithoutBuyingTheSameOrderTwice() {
        InMemorySourcingStrategyRepository mappings = new InMemorySourcingStrategyRepository();
        CapturingAliExpressPort aliExpressPort = new CapturingAliExpressPort();
        InMemoryOrderCommandPort commands = new InMemoryOrderCommandPort();
        DropshippingFulfillmentService service = new DropshippingFulfillmentService(
                mappings,
                aliExpressPort,
                commands,
                new InMemoryShippingOptionsRepository(),
                localProductId -> {
                }
        );
        service.mapProductToAliExpress(new ProductAliExpressMapping(
                new LocalProductId("shop-product-1"),
                new AliExpressProductId("100500123"),
                new AliExpressSkuId("200300456")
        ));

        PlacedAliExpressOrder first = service.placeAliExpressOrder(order());
        PlacedAliExpressOrder replay = service.placeAliExpressOrder(order());

        assertThat(replay).isEqualTo(first);
        assertThat(aliExpressPort.capturedRequests).hasSize(1);
    }

    @Test
    void blocksAutomaticRetryWhenAliExpressResultIsUnknown() {
        InMemorySourcingStrategyRepository mappings = new InMemorySourcingStrategyRepository();
        CapturingAliExpressPort aliExpressPort = new CapturingAliExpressPort();
        aliExpressPort.unexpectedFailure = new RuntimeException("timeout after request write");
        DropshippingFulfillmentService service = service(mappings, aliExpressPort);
        service.mapProductToAliExpress(new ProductAliExpressMapping(
                new LocalProductId("shop-product-1"),
                new AliExpressProductId("100500123"),
                new AliExpressSkuId("200300456")
        ));

        assertThatThrownBy(() -> service.placeAliExpressOrder(order()))
                .isInstanceOf(RuntimeException.class)
                .hasMessageContaining("timeout");
        assertThatThrownBy(() -> service.placeAliExpressOrder(order()))
                .isInstanceOf(AliExpressOrderConflictException.class);
        assertThat(aliExpressPort.capturedRequests).hasSize(1);
    }

    @Test
    void failsWhenProductHasNoAliExpressMapping() {
        DropshippingFulfillmentService service = new DropshippingFulfillmentService(
                new InMemorySourcingStrategyRepository(),
                new CapturingAliExpressPort(),
                new InMemoryOrderCommandPort(),
                new InMemoryShippingOptionsRepository(),
                localProductId -> {
                }
        );

        assertThatThrownBy(() -> service.placeAliExpressOrder(order()))
                .isInstanceOf(MissingProductAliExpressMappingException.class)
                .hasMessageContaining("shop-product-1");
    }

    @Test
    void usesFirstEnabledBackupWhenPrimaryIsDisabledAndBackupIsAllowed() {
        InMemorySourcingStrategyRepository mappings = new InMemorySourcingStrategyRepository();
        mappings.save(new ProductSourcingStrategy(
                new LocalProductId("shop-product-1"),
                List.of(
                        new AliExpressSourceCandidate(
                                1L,
                                new LocalProductId("shop-product-1"),
                                AliExpressSourceType.PRIMARY,
                                1,
                                new AliExpressProductId("100500111"),
                                new AliExpressSkuId("200300111"),
                                null,
                                false,
                                null
                        ),
                        new AliExpressSourceCandidate(
                                2L,
                                new LocalProductId("shop-product-1"),
                                AliExpressSourceType.BACKUP,
                                2,
                                new AliExpressProductId("100500222"),
                                new AliExpressSkuId("200300222"),
                                "Backup Shipping",
                                true,
                                null
                        )
                )
        ));
        CapturingAliExpressPort aliExpressPort = new CapturingAliExpressPort();
        DropshippingFulfillmentService service = service(mappings, aliExpressPort);

        service.placeAliExpressOrder(new DropshippingOrder(
                "STORE-backup-selection-1",
                order().shippingAddress(),
                order().lines(),
                null
        ));

        assertThat(aliExpressPort.capturedRequest.items()).singleElement().satisfies(item -> {
            assertThat(item.productId().value()).isEqualTo("100500222");
            assertThat(item.skuId().value()).isEqualTo("200300222");
            assertThat(item.logisticsServiceName()).isEqualTo("Backup Shipping");
        });
    }

    @Test
    void retriesRejectedPrimaryWithBackupWhenBackupFreightIsNotMoreExpensive() {
        InMemorySourcingStrategyRepository mappings = sourcingWithEnabledBackup();
        InMemoryShippingOptionsRepository shipping = shippingCosts("5.00", "5.00");
        CapturingAliExpressPort aliExpressPort = new CapturingAliExpressPort();
        aliExpressPort.sourceRejectionsRemaining = 1;
        DropshippingFulfillmentService service = service(mappings, aliExpressPort, shipping);

        PlacedAliExpressOrder result = service.placeAliExpressOrder(orderWithoutForcedLogistics());

        assertThat(result.aliExpressOrderId()).isEqualTo("ae-order-1");
        assertThat(aliExpressPort.capturedRequests).hasSize(2);
        assertThat(aliExpressPort.capturedRequests.get(0).items().get(0).productId().value())
                .isEqualTo("100500111");
        assertThat(aliExpressPort.capturedRequests.get(1).items().get(0).productId().value())
                .isEqualTo("100500222");
    }

    @Test
    void doesNotRetryRejectedPrimaryWhenBackupFreightIsMoreExpensive() {
        InMemorySourcingStrategyRepository mappings = sourcingWithEnabledBackup();
        InMemoryShippingOptionsRepository shipping = shippingCosts("5.00", "5.01");
        CapturingAliExpressPort aliExpressPort = new CapturingAliExpressPort();
        aliExpressPort.sourceRejectionsRemaining = 1;
        DropshippingFulfillmentService service = service(mappings, aliExpressPort, shipping);

        assertThatThrownBy(() -> service.placeAliExpressOrder(orderWithoutForcedLogistics()))
                .isInstanceOf(AliExpressSourceRejectedException.class);
        assertThat(aliExpressPort.capturedRequests).hasSize(1);
    }

    @Test
    void refreshesShippingOptionsAndUpdatesDefaultLogisticsServiceOnSource() {
        InMemorySourcingStrategyRepository mappings = new InMemorySourcingStrategyRepository();
        CapturingAliExpressPort aliExpressPort = new CapturingAliExpressPort();
        InMemoryShippingOptionsRepository shippingOptionsRepository = new InMemoryShippingOptionsRepository();
        DropshippingFulfillmentService service = new DropshippingFulfillmentService(
                mappings,
                aliExpressPort,
                new InMemoryOrderCommandPort(),
                shippingOptionsRepository,
                localProductId -> {
                }
        );
        service.mapProductToAliExpress(new ProductAliExpressMapping(
                new LocalProductId("shop-product-1"),
                new AliExpressProductId("100500123"),
                new AliExpressSkuId("200300456")
        ));
        Long sourceId = service.getProductSourcingStrategy(new LocalProductId("shop-product-1"))
                .primarySource()
                .sourceId();

        ProductShippingOptionsSnapshot snapshot = service.refreshShippingOptions(
                new LocalProductId("shop-product-1"),
                sourceId,
                "pl",
                2
        );

        assertThat(snapshot.countryIsoCode()).isEqualTo("PL");
        assertThat(snapshot.quantity()).isEqualTo(2);
        // Wariant ze zmapowanego źródła musi dojechać do wyceny — bez niego
        // AliExpress odmawia („skuId is need") i sklep nie zna kosztu wysyłki.
        assertThat(aliExpressPort.capturedShippingSkuId).isNotNull();
        assertThat(aliExpressPort.capturedShippingSkuId.value()).isEqualTo("200300456");
        // Koszt własny pochodzi z tego samego odświeżenia co wysyłka — inaczej
        // próg opłacalności liczyłby się z ceny wpisanej kiedyś ręcznie.
        assertThat(snapshot.unitCostAmount()).isEqualByComparingTo("32.69");
        assertThat(snapshot.unitCostCurrency()).isEqualTo("PLN");
        assertThat(snapshot.options()).extracting(AliExpressShippingOption::serviceName)
                .containsExactly("CAINIAO_STANDARD", "CAINIAO_SAVER");
        assertThat(shippingOptionsRepository.saved).isSameAs(snapshot);
        assertThat(service.getProductSourcingStrategy(new LocalProductId("shop-product-1")).primarySource().logisticsServiceName())
                .isEqualTo("CAINIAO_STANDARD");
    }

    @Test
    void failsBeforeAliExpressCallWhenLocalProductDoesNotExistInCentralCatalog() {
        CapturingAliExpressPort aliExpressPort = new CapturingAliExpressPort();
        DropshippingFulfillmentService service = new DropshippingFulfillmentService(
                new InMemorySourcingStrategyRepository(),
                aliExpressPort,
                new InMemoryOrderCommandPort(),
                new InMemoryShippingOptionsRepository(),
                localProductId -> {
                    throw new ProductCatalogValidationException("localProductId", "Supabase product does not exist: " + localProductId.value());
                }
        );

        assertThatThrownBy(() -> service.placeAliExpressOrder(order()))
                .isInstanceOf(ProductCatalogValidationException.class)
                .hasMessageContaining("shop-product-1");
        assertThat(aliExpressPort.capturedRequest).isNull();
    }

    @Test
    void rejectsMissingExternalOrderIdBeforeCallingAliExpress() {
        InMemorySourcingStrategyRepository mappings = new InMemorySourcingStrategyRepository();
        CapturingAliExpressPort aliExpressPort = new CapturingAliExpressPort();
        DropshippingFulfillmentService service = service(mappings, aliExpressPort);
        DropshippingOrder valid = order();

        assertThatThrownBy(() -> service.placeAliExpressOrder(new DropshippingOrder(
                null,
                valid.shippingAddress(),
                valid.lines(),
                valid.logisticsServiceName()
        )))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("externalOrderId");
        assertThat(aliExpressPort.capturedRequests).isEmpty();
    }

    private DropshippingOrder order() {
        return new DropshippingOrder(
                "00000000-0000-0000-0000-000000000001",
                new CustomerShippingAddress(
                        "Jan Kowalski",
                        "+48123123123",
                        "jan@example.com",
                        "PL",
                        "Mazowieckie",
                        "Warszawa",
                        "Prosta 1",
                        null,
                        "00-001"
                ),
                List.of(new DropshippingOrderLine(new LocalProductId("shop-product-1"), 2)),
                "AliExpress Standard Shipping"
        );
    }

    private DropshippingOrder orderWithoutForcedLogistics() {
        DropshippingOrder order = order();
        return new DropshippingOrder(
                order.externalOrderId(),
                order.shippingAddress(),
                order.lines(),
                null
        );
    }

    private InMemorySourcingStrategyRepository sourcingWithEnabledBackup() {
        InMemorySourcingStrategyRepository mappings = new InMemorySourcingStrategyRepository();
        mappings.save(new ProductSourcingStrategy(
                new LocalProductId("shop-product-1"),
                List.of(
                        new AliExpressSourceCandidate(
                                1L,
                                new LocalProductId("shop-product-1"),
                                AliExpressSourceType.PRIMARY,
                                1,
                                new AliExpressProductId("100500111"),
                                new AliExpressSkuId("200300111"),
                                "PRIMARY_SHIPPING",
                                true,
                                null
                        ),
                        new AliExpressSourceCandidate(
                                2L,
                                new LocalProductId("shop-product-1"),
                                AliExpressSourceType.BACKUP,
                                2,
                                new AliExpressProductId("100500222"),
                                new AliExpressSkuId("200300222"),
                                "BACKUP_SHIPPING",
                                true,
                                null
                        )
                )
        ));
        return mappings;
    }

    private InMemoryShippingOptionsRepository shippingCosts(String primary, String backup) {
        InMemoryShippingOptionsRepository repository = new InMemoryShippingOptionsRepository();
        repository.save(shippingSnapshot(1L, "PRIMARY_SHIPPING", primary));
        repository.save(shippingSnapshot(2L, "BACKUP_SHIPPING", backup));
        return repository;
    }

    private ProductShippingOptionsSnapshot shippingSnapshot(Long sourceId, String serviceName, String amount) {
        return new ProductShippingOptionsSnapshot(
                sourceId,
                new LocalProductId("shop-product-1"),
                new AliExpressProductId(sourceId == 1L ? "100500111" : "100500222"),
                new AliExpressSkuId(sourceId == 1L ? "200300111" : "200300222"),
                "PL",
                2,
                java.time.Instant.now(),
                List.of(new AliExpressShippingOption(
                        serviceName,
                        "8-14day",
                        new BigDecimal(amount),
                        "USD",
                        "0",
                        null
                )),
                new BigDecimal("12.34"),
                "PLN"
        );
    }

    private DropshippingFulfillmentService service(
            InMemorySourcingStrategyRepository mappings,
            CapturingAliExpressPort aliExpressPort
    ) {
        return service(mappings, aliExpressPort, new InMemoryShippingOptionsRepository());
    }

    private DropshippingFulfillmentService service(
            InMemorySourcingStrategyRepository mappings,
            CapturingAliExpressPort aliExpressPort,
            InMemoryShippingOptionsRepository shippingOptionsRepository
    ) {
        return new DropshippingFulfillmentService(
                mappings,
                aliExpressPort,
                new InMemoryOrderCommandPort(),
                shippingOptionsRepository,
                localProductId -> {
                }
        );
    }

    private static class InMemorySourcingStrategyRepository implements ProductSourcingStrategyRepository {

        private final Map<LocalProductId, ProductSourcingStrategy> mappings = new HashMap<>();
        private long nextId = 1;

        @Override
        public List<ProductSourcingStrategy> findAll() {
            return List.copyOf(mappings.values());
        }

        @Override
        public Optional<ProductSourcingStrategy> findByLocalProductId(LocalProductId localProductId) {
            return Optional.ofNullable(mappings.get(localProductId));
        }

        @Override
        public Optional<AliExpressSourceCandidate> findSource(LocalProductId localProductId, Long sourceId) {
            return findByLocalProductId(localProductId).stream()
                    .flatMap(strategy -> strategy.sources().stream())
                    .filter(source -> source.sourceId().equals(sourceId))
                    .findFirst();
        }

        @Override
        public ProductSourcingStrategy save(ProductSourcingStrategy strategy) {
            ProductSourcingStrategy saved = new ProductSourcingStrategy(
                    strategy.localProductId(),
                    strategy.sources().stream()
                            .map(source -> new AliExpressSourceCandidate(
                                    source.sourceId() == null ? nextId++ : source.sourceId(),
                                    source.localProductId(),
                                    source.type(),
                                    source.priority(),
                                    source.aliExpressProductId(),
                                    source.aliExpressSkuId(),
                                    source.logisticsServiceName(),
                                    source.enabled(),
                                    source.notes()
                            ))
                            .toList()
            );
            mappings.put(saved.localProductId(), saved);
            return saved;
        }

        @Override
        public AliExpressSourceCandidate saveSource(AliExpressSourceCandidate source) {
            ProductSourcingStrategy existing = mappings.get(source.localProductId());
            List<AliExpressSourceCandidate> sources = existing.sources().stream()
                    .map(candidate -> candidate.sourceId().equals(source.sourceId()) ? source : candidate)
                    .toList();
            ProductSourcingStrategy saved = new ProductSourcingStrategy(source.localProductId(), sources);
            mappings.put(source.localProductId(), saved);
            return source;
        }

        @Override
        public void deleteSource(LocalProductId localProductId, Long sourceId) {
            throw new UnsupportedOperationException();
        }
    }

    private static class CapturingAliExpressPort implements AliExpressDropshippingPort {

        private AliExpressOrderRequest capturedRequest;
        private final List<AliExpressOrderRequest> capturedRequests = new ArrayList<>();
        private int sourceRejectionsRemaining;
        private RuntimeException unexpectedFailure;
        private AliExpressSkuId capturedShippingSkuId;

        @Override
        public PlacedAliExpressOrder placeOrder(AliExpressOrderRequest orderRequest) {
            capturedRequest = orderRequest;
            capturedRequests.add(orderRequest);
            if (unexpectedFailure != null) {
                throw unexpectedFailure;
            }
            if (sourceRejectionsRemaining-- > 0) {
                throw new AliExpressSourceRejectedException("SKU_NOT_EXIST", null);
            }
            return new PlacedAliExpressOrder("ae-order-1", "{}");
        }

        @Override
        public dev.aidropshipping.aliexpressexchange.domain.model.AliExpressOrderStatus getOrderStatus(String aliExpressOrderId) {
            throw new UnsupportedOperationException();
        }

        @Override
        public dev.aidropshipping.aliexpressexchange.domain.model.ShipmentTracking getTracking(String aliExpressOrderId) {
            throw new UnsupportedOperationException();
        }

        @Override
        public void validateProductSource(
                dev.aidropshipping.aliexpressexchange.domain.model.AliExpressProductId productId,
                dev.aidropshipping.aliexpressexchange.domain.model.AliExpressSkuId skuId
        ) {
        }

        @Override
        public List<dev.aidropshipping.aliexpressexchange.domain.model.AliExpressSkuVariant> getProductVariants(AliExpressProductId productId) {
            return List.of(new dev.aidropshipping.aliexpressexchange.domain.model.AliExpressSkuVariant(
                    "200300456",
                    "14:200002130",
                    "Green Suit",
                    12,
                    true,
                    null,
                    new BigDecimal("32.69"),
                    "PLN"
            ));
        }

        @Override
        public List<AliExpressShippingOption> getShippingOptions(
                AliExpressProductId productId,
                AliExpressSkuId skuId,
                int quantity,
                String countryIsoCode
        ) {
            capturedShippingSkuId = skuId;
            return List.of(
                    new AliExpressShippingOption(
                            "CAINIAO_STANDARD",
                            "8-14day",
                            new BigDecimal("2.49"),
                            "USD",
                            "0",
                            null
                    ),
                    new AliExpressShippingOption(
                            "CAINIAO_SAVER",
                            "15-30day",
                            new BigDecimal("0.99"),
                            "USD",
                            "0",
                            null
                    )
            );
        }

        @Override
        public List<dev.aidropshipping.aliexpressexchange.domain.model.AliExpressAddressNode> getAddressProvinces(String countryIsoCode) {
            return List.of();
        }

        @Override
        public List<dev.aidropshipping.aliexpressexchange.domain.model.AliExpressAddressNode> getAddressCities(String countryIsoCode, String provinceId) {
            return List.of();
        }
    }

    private static class InMemoryOrderCommandPort implements AliExpressOrderCommandPort {

        private String externalOrderId;
        private String fingerprint;
        private String status;
        private PlacedAliExpressOrder placedOrder;

        @Override
        public Optional<PlacedAliExpressOrder> findSucceeded(String requestedExternalOrderId, String requestedFingerprint) {
            if (!"SUCCEEDED".equals(status) || !requestedExternalOrderId.equals(externalOrderId)) return Optional.empty();
            if (!requestedFingerprint.equals(fingerprint)) throw new AliExpressOrderConflictException(requestedExternalOrderId);
            return Optional.of(placedOrder);
        }

        @Override
        public Optional<PlacedAliExpressOrder> reserve(String requestedExternalOrderId, String requestedFingerprint) {
            if (externalOrderId == null) {
                externalOrderId = requestedExternalOrderId;
                fingerprint = requestedFingerprint;
                status = "SUBMITTING";
                return Optional.empty();
            }
            if (!externalOrderId.equals(requestedExternalOrderId)) {
                throw new IllegalStateException("Test command port supports one order");
            }
            if ("SUCCEEDED".equals(status) && fingerprint.equals(requestedFingerprint)) {
                return Optional.of(placedOrder);
            }
            if ("KNOWN_REJECTED".equals(status)) {
                fingerprint = requestedFingerprint;
                status = "SUBMITTING";
                return Optional.empty();
            }
            throw new AliExpressOrderConflictException(requestedExternalOrderId);
        }

        @Override
        public void markSucceeded(
                String requestedExternalOrderId,
                String requestedFingerprint,
                PlacedAliExpressOrder order
        ) {
            requireOwner(requestedExternalOrderId, requestedFingerprint);
            placedOrder = order;
            status = "SUCCEEDED";
        }

        @Override
        public void markKnownRejected(
                String requestedExternalOrderId,
                String requestedFingerprint,
                RuntimeException rejection
        ) {
            requireOwner(requestedExternalOrderId, requestedFingerprint);
            status = "KNOWN_REJECTED";
        }

        @Override
        public void markUnknown(
                String requestedExternalOrderId,
                String requestedFingerprint,
                RuntimeException failure
        ) {
            requireOwner(requestedExternalOrderId, requestedFingerprint);
            status = "UNKNOWN";
        }

        private void requireOwner(String requestedExternalOrderId, String requestedFingerprint) {
            if (!requestedExternalOrderId.equals(externalOrderId)
                    || !requestedFingerprint.equals(fingerprint)
                    || !"SUBMITTING".equals(status)) {
                throw new AliExpressOrderConflictException(requestedExternalOrderId);
            }
        }
    }

    private static class InMemoryShippingOptionsRepository implements ProductShippingOptionsRepository {

        private ProductShippingOptionsSnapshot saved;
        private final Map<Long, ProductShippingOptionsSnapshot> snapshots = new HashMap<>();

        @Override
        public ProductShippingOptionsSnapshot save(ProductShippingOptionsSnapshot snapshot) {
            saved = snapshot;
            snapshots.put(snapshot.sourceId(), snapshot);
            return snapshot;
        }

        @Override
        public Optional<ProductShippingOptionsSnapshot> findLatest(Long sourceId, String countryIsoCode, int quantity) {
            return Optional.ofNullable(snapshots.get(sourceId))
                    .filter(snapshot -> snapshot.countryIsoCode().equals(countryIsoCode))
                    .filter(snapshot -> snapshot.quantity() == quantity);
        }
    }
}
