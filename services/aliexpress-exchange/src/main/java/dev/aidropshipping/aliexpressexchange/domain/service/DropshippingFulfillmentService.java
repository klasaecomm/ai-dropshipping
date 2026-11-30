package dev.aidropshipping.aliexpressexchange.domain.service;

import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Instant;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.function.Function;
import java.util.stream.Collectors;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import dev.aidropshipping.aliexpressexchange.domain.model.AliExpressDeliveryOption;
import dev.aidropshipping.aliexpressexchange.domain.model.AliExpressAddressNode;
import dev.aidropshipping.aliexpressexchange.domain.model.AliExpressOrderItem;
import dev.aidropshipping.aliexpressexchange.domain.model.AliExpressOrderRequest;
import dev.aidropshipping.aliexpressexchange.domain.model.AliExpressOrderStatus;
import dev.aidropshipping.aliexpressexchange.domain.model.AliExpressProductId;
import dev.aidropshipping.aliexpressexchange.domain.model.AliExpressShippingOption;
import dev.aidropshipping.aliexpressexchange.domain.model.AliExpressSkuId;
import dev.aidropshipping.aliexpressexchange.domain.model.AliExpressSkuVariant;
import dev.aidropshipping.aliexpressexchange.domain.model.AliExpressSourceCandidate;
import dev.aidropshipping.aliexpressexchange.domain.model.AliExpressSourcePreference;
import dev.aidropshipping.aliexpressexchange.domain.model.AliExpressSourceRejectedException;
import dev.aidropshipping.aliexpressexchange.domain.model.AliExpressSourceType;
import dev.aidropshipping.aliexpressexchange.domain.model.DropshippingOrder;
import dev.aidropshipping.aliexpressexchange.domain.model.DropshippingOrderLine;
import dev.aidropshipping.aliexpressexchange.domain.model.LocalProductId;
import dev.aidropshipping.aliexpressexchange.domain.model.KnownAliExpressOrderRejection;
import dev.aidropshipping.aliexpressexchange.domain.model.PlacedAliExpressOrder;
import dev.aidropshipping.aliexpressexchange.domain.model.ProductAliExpressMapping;
import dev.aidropshipping.aliexpressexchange.domain.model.ProductShippingOptionsSnapshot;
import dev.aidropshipping.aliexpressexchange.domain.model.ProductSourcingStrategy;
import dev.aidropshipping.aliexpressexchange.domain.model.ShipmentTracking;
import dev.aidropshipping.aliexpressexchange.domain.port.AliExpressDropshippingPort;
import dev.aidropshipping.aliexpressexchange.domain.port.AliExpressOrderCommandPort;
import dev.aidropshipping.aliexpressexchange.domain.port.ProductCatalogPort;
import dev.aidropshipping.aliexpressexchange.domain.port.ProductShippingOptionsRepository;
import dev.aidropshipping.aliexpressexchange.domain.port.ProductSourcingStrategyRepository;

@Service
@RequiredArgsConstructor
@Slf4j
public class DropshippingFulfillmentService {

    private final ProductSourcingStrategyRepository sourcingStrategyRepository;
    private final AliExpressDropshippingPort aliExpressDropshippingPort;
    private final AliExpressOrderCommandPort orderCommandPort;
    private final ProductShippingOptionsRepository shippingOptionsRepository;
    private final ProductCatalogPort productCatalogPort;

    public ProductAliExpressMapping mapProductToAliExpress(ProductAliExpressMapping mapping) {
        return sourcingStrategyRepository.withMutationLock(mapping.localProductId(), () -> {
            productCatalogPort.requireProductExists(mapping.localProductId());
            AliExpressSourceCandidate source = new AliExpressSourceCandidate(
                    null,
                    mapping.localProductId(),
                    AliExpressSourceType.PRIMARY,
                    1,
                    mapping.aliExpressProductId(),
                    mapping.aliExpressSkuId(),
                    null,
                    true,
                    null
            );
            ProductSourcingStrategy saved = sourcingStrategyRepository.save(new ProductSourcingStrategy(
                    mapping.localProductId(),
                    List.of(source)
            ));
            AliExpressSourceCandidate primary = saved.primarySource();
            return new ProductAliExpressMapping(
                    saved.localProductId(),
                    primary.aliExpressProductId(),
                    primary.aliExpressSkuId()
            );
        });
    }

    public List<ProductSourcingStrategy> getProductSourcingStrategies() {
        return sourcingStrategyRepository.findAll();
    }

    public ProductSourcingStrategy getProductSourcingStrategy(LocalProductId localProductId) {
        return sourcingStrategyRepository.findByLocalProductId(localProductId)
                .orElseThrow(() -> new MissingProductAliExpressMappingException(localProductId));
    }

    public ProductSourcingStrategy saveProductSourcingStrategy(ProductSourcingStrategy strategy) {
        return sourcingStrategyRepository.withMutationLock(strategy.localProductId(), () -> {
            productCatalogPort.requireProductExists(strategy.localProductId());
            return sourcingStrategyRepository.save(strategy);
        });
    }

    public AliExpressSourceCandidate saveProductSource(AliExpressSourceCandidate source) {
        return sourcingStrategyRepository.withMutationLock(source.localProductId(), () -> {
            productCatalogPort.requireProductExists(source.localProductId());
            ProductSourcingStrategy existing = sourcingStrategyRepository.findByLocalProductId(source.localProductId())
                    .orElse(null);

            if (existing == null) {
                ProductSourcingStrategy saved = sourcingStrategyRepository.save(new ProductSourcingStrategy(
                        source.localProductId(),
                        List.of(source)
                ));
                return saved.sources().stream()
                        .filter(candidate -> candidate.priority() == source.priority())
                        .findFirst()
                        .orElseThrow();
            }

            if (source.sourceId() == null) {
                List<AliExpressSourceCandidate> sources = new java.util.ArrayList<>(existing.sources());
                sources.add(source);
                ProductSourcingStrategy saved = sourcingStrategyRepository.save(new ProductSourcingStrategy(
                        source.localProductId(),
                        sources
                ));
                return saved.sources().stream()
                        .filter(candidate -> candidate.priority() == source.priority())
                        .findFirst()
                        .orElseThrow();
            }

            boolean sourceExists = existing.sources().stream()
                    .anyMatch(candidate -> candidate.sourceId().equals(source.sourceId()));
            if (!sourceExists) {
                throw new AliExpressSourceSelectionException(source.localProductId(), "source does not exist");
            }
            List<AliExpressSourceCandidate> updatedSources = existing.sources().stream()
                    .map(candidate -> candidate.sourceId().equals(source.sourceId()) ? source : candidate)
                    .toList();
            new ProductSourcingStrategy(source.localProductId(), updatedSources);
            return sourcingStrategyRepository.saveSource(source);
        });
    }

    public void deleteProductSource(LocalProductId localProductId, Long sourceId) {
        sourcingStrategyRepository.withMutationLock(localProductId, () -> {
            AliExpressSourceCandidate source = sourcingStrategyRepository.findSource(localProductId, sourceId)
                    .orElseThrow(() -> new AliExpressSourceSelectionException(localProductId, "source does not exist"));
            if (source.primary()) {
                throw new AliExpressSourceSelectionException(localProductId, "primary source cannot be deleted");
            }
            sourcingStrategyRepository.deleteSource(localProductId, sourceId);
                return null;
        });
    }

    public ProductSourcingStrategy reorderProductSources(LocalProductId localProductId, Map<Long, Integer> prioritiesBySourceId) {
        return sourcingStrategyRepository.withMutationLock(localProductId, () -> {
            ProductSourcingStrategy existing = getProductSourcingStrategy(localProductId);
            Map<Long, AliExpressSourceCandidate> existingById = existing.sources().stream()
                    .collect(Collectors.toMap(AliExpressSourceCandidate::sourceId, Function.identity()));

            List<AliExpressSourceCandidate> reordered = existing.sources().stream()
                    .map(source -> {
                        Integer priority = prioritiesBySourceId.get(source.sourceId());
                        if (priority == null) {
                            return source;
                        }
                        return new AliExpressSourceCandidate(
                                source.sourceId(),
                                source.localProductId(),
                                source.type(),
                                priority,
                                source.aliExpressProductId(),
                                source.aliExpressSkuId(),
                                source.logisticsServiceName(),
                                source.enabled(),
                                source.notes()
                        );
                    })
                    .toList();

            for (Long sourceId : prioritiesBySourceId.keySet()) {
                if (!existingById.containsKey(sourceId)) {
                    throw new AliExpressSourceSelectionException(localProductId, "source " + sourceId + " does not exist");
                }
            }

            return sourcingStrategyRepository.save(new ProductSourcingStrategy(localProductId, reordered));
        });
    }

    public ProductShippingOptionsSnapshot refreshShippingOptions(
            LocalProductId localProductId,
            Long sourceId,
            String countryIsoCode,
            int quantity
    ) {
        AliExpressSourceCandidate source = sourcingStrategyRepository.findSource(localProductId, sourceId)
                .filter(AliExpressSourceCandidate::enabled)
                .orElseThrow(() -> new AliExpressSourceSelectionException(localProductId, "source is missing or disabled"));

        String normalizedCountry = normalizeCountry(countryIsoCode);
        log.info(
                "Refreshing AliExpress shipping options localProductId={} sourceId={} productId={} skuId={} countryIsoCode={} quantity={}",
                localProductId.value(),
                source.sourceId(),
                source.aliExpressProductId().value(),
                source.aliExpressSkuId().value(),
                normalizedCountry,
                quantity
        );
        List<AliExpressShippingOption> options = aliExpressDropshippingPort.getShippingOptions(
                source.aliExpressProductId(),
                source.aliExpressSkuId(),
                quantity,
                normalizedCountry
        );
        AliExpressSkuVariant pricedVariant = quotedVariant(source);
        ProductShippingOptionsSnapshot snapshot = shippingOptionsRepository.save(new ProductShippingOptionsSnapshot(
                source.sourceId(),
                source.localProductId(),
                source.aliExpressProductId(),
                source.aliExpressSkuId(),
                normalizedCountry,
                quantity,
                Instant.now(),
                options,
                pricedVariant == null ? null : pricedVariant.offerSalePrice(),
                pricedVariant == null ? null : pricedVariant.currency()
        ));
        log.info(
                "Saved AliExpress shipping options localProductId={} sourceId={} countryIsoCode={} quantity={} optionCount={} defaultService={}",
                localProductId.value(),
                source.sourceId(),
                normalizedCountry,
                quantity,
                snapshot.options().size(),
                snapshot.defaultOption() == null ? null : snapshot.defaultOption().serviceName()
        );
        updateDefaultLogisticsServiceName(source, snapshot);
        return snapshot;
    }

    /**
     * Cena, którą zapłacimy dostawcy za ten wariant.
     *
     * <p>Pobieramy ją przy tym samym odświeżeniu co koszt wysyłki, żeby obie
     * liczby pochodziły z jednej chwili. Gdy dostawca nie odpowie albo nie poda
     * ceny, snapshot zostaje bez niej — to nie jest powód, żeby wywalić całą
     * wycenę wysyłki, bo sklep umie wtedy sięgnąć po koszt z karty produktu.
     */
    private AliExpressSkuVariant quotedVariant(AliExpressSourceCandidate source) {
        try {
            return aliExpressDropshippingPort.getProductVariants(source.aliExpressProductId()).stream()
                    .filter(variant -> source.aliExpressSkuId().value().equals(variant.skuId()))
                    .filter(variant -> variant.offerSalePrice() != null)
                    .findFirst()
                    .orElse(null);
        } catch (RuntimeException exception) {
            log.warn(
                    "Could not read AliExpress unit cost localProductId={} sourceId={} productId={} skuId={} reason={}",
                    source.localProductId().value(),
                    source.sourceId(),
                    source.aliExpressProductId().value(),
                    source.aliExpressSkuId().value(),
                    exception.getMessage()
            );
            return null;
        }
    }

    public ProductShippingOptionsSnapshot getCachedShippingOptions(
            LocalProductId localProductId,
            Long sourceId,
            String countryIsoCode,
            int quantity
    ) {
        AliExpressSourceCandidate source = sourcingStrategyRepository.findSource(localProductId, sourceId)
                .orElseThrow(() -> new AliExpressSourceSelectionException(localProductId, "source does not exist"));
        String normalizedCountry = normalizeCountry(countryIsoCode);
        return shippingOptionsRepository.findLatest(source.sourceId(), normalizedCountry, quantity)
                .filter(snapshot -> snapshot.aliExpressProductId().equals(source.aliExpressProductId())
                        && snapshot.aliExpressSkuId().equals(source.aliExpressSkuId()))
                .map(snapshot -> {
                    log.debug(
                            "AliExpress shipping options cache hit localProductId={} sourceId={} countryIsoCode={} quantity={} optionCount={} refreshedAt={}",
                            localProductId.value(),
                            source.sourceId(),
                            normalizedCountry,
                            quantity,
                            snapshot.options().size(),
                            snapshot.refreshedAt()
                    );
                    return snapshot;
                })
                .orElseGet(() -> {
                    log.info(
                            "AliExpress shipping options cache miss localProductId={} sourceId={} countryIsoCode={} quantity={}",
                            localProductId.value(),
                            source.sourceId(),
                            normalizedCountry,
                            quantity
                    );
                    return refreshShippingOptions(localProductId, sourceId, normalizedCountry, quantity);
                });
    }

    public PlacedAliExpressOrder placeAliExpressOrder(DropshippingOrder order) {
        long startedAt = System.nanoTime();
        String externalOrderId = resolveExternalOrderId(order.externalOrderId());
        log.info(
                "aliexpress_fulfillment stage=order_started externalOrderId={} lineCount={} logisticsServiceName={}",
                externalOrderId,
                order.lines().size(),
                order.logisticsServiceName()
        );
        String requestFingerprint = orderFingerprint(order);
        Optional<PlacedAliExpressOrder> completed = orderCommandPort.findSucceeded(externalOrderId, requestFingerprint);
        if (completed.isPresent()) {
            return completed.orElseThrow();
        }
        List<ResolvedOrderLine> resolvedLines = order.lines().stream()
                .map(line -> {
                    productCatalogPort.requireProductExists(line.localProductId());
                    AliExpressSourceCandidate source = selectSource(
                            line.localProductId(),
                            line.sourcePreference(),
                            line.sourceId()
                    );

                    return new ResolvedOrderLine(line, source);
                })
                .toList();

        Optional<PlacedAliExpressOrder> replay = orderCommandPort.reserve(externalOrderId, requestFingerprint);
        if (replay.isPresent()) {
            log.info(
                    "AliExpress order command replayed externalOrderId={} aliExpressOrderId={}",
                    externalOrderId,
                    replay.orElseThrow().aliExpressOrderId()
            );
            return replay.orElseThrow();
        }

        try {
            PlacedAliExpressOrder placedOrder = submitWithPriceSafeFallback(externalOrderId, order, resolvedLines);
            orderCommandPort.markSucceeded(externalOrderId, requestFingerprint, placedOrder);
            log.info(
                    "aliexpress_fulfillment stage=order_completed externalOrderId={} aliExpressOrderId={} itemCount={} durationMs={}",
                    externalOrderId,
                    placedOrder.aliExpressOrderId(),
                    resolvedLines.size(),
                    elapsedMillis(startedAt)
            );
            return placedOrder;
        } catch (RuntimeException exception) {
            if (exception instanceof KnownAliExpressOrderRejection) {
                orderCommandPort.markKnownRejected(externalOrderId, requestFingerprint, exception);
            } else {
                orderCommandPort.markUnknown(externalOrderId, requestFingerprint, exception);
            }
            log.warn(
                    "aliexpress_fulfillment stage=order_failed externalOrderId={} itemCount={} exceptionType={} durationMs={}",
                    externalOrderId,
                    resolvedLines.size(),
                    exception.getClass().getSimpleName(),
                    elapsedMillis(startedAt)
            );
            throw exception;
        }
    }

    private PlacedAliExpressOrder submitWithPriceSafeFallback(
            String externalOrderId,
            DropshippingOrder order,
            List<ResolvedOrderLine> resolvedLines
    ) {
        try {
            return aliExpressDropshippingPort.placeOrder(orderRequest(externalOrderId, order, resolvedLines));
        } catch (AliExpressSourceRejectedException exception) {
            List<ResolvedOrderLine> fallbacks = comparableFallbacks(order, resolvedLines);
            if (fallbacks.isEmpty()) {
                log.warn(
                        "AliExpress source rejected order and no non-more-expensive fallback is available externalOrderId={}",
                        externalOrderId
                );
                throw exception;
            }
            AliExpressSourceRejectedException lastRejection = exception;
            for (ResolvedOrderLine selected : fallbacks) {
                log.warn(
                        "Retrying rejected AliExpress order with price-safe backup externalOrderId={} sourceId={} priority={}",
                        externalOrderId,
                        selected.source().sourceId(),
                        selected.source().priority()
                );
                try {
                    return aliExpressDropshippingPort.placeOrder(orderRequest(
                            externalOrderId, order, List.of(selected)));
                } catch (AliExpressSourceRejectedException fallbackRejection) {
                    lastRejection = fallbackRejection;
                    log.warn(
                            "AliExpress backup source rejected order externalOrderId={} sourceId={} priority={}",
                            externalOrderId,
                            selected.source().sourceId(),
                            selected.source().priority()
                    );
                }
            }
            throw lastRejection;
        }
    }

    private AliExpressOrderRequest orderRequest(
            String externalOrderId,
            DropshippingOrder order,
            List<ResolvedOrderLine> resolvedLines
    ) {
        List<AliExpressOrderItem> items = resolvedLines.stream()
                .map(resolved -> new AliExpressOrderItem(
                        resolved.source().aliExpressProductId(),
                        resolved.source().aliExpressSkuId(),
                        resolved.line().quantity(),
                        logisticsServiceName(order.logisticsServiceName(), resolved.source().logisticsServiceName())
                ))
                .toList();
        return new AliExpressOrderRequest(externalOrderId, order.shippingAddress(), items);
    }

    private List<ResolvedOrderLine> comparableFallbacks(
            DropshippingOrder order,
            List<ResolvedOrderLine> resolvedLines
    ) {
        if (resolvedLines.size() != 1) {
            log.warn("AliExpress automatic source fallback is disabled for multi-line orders lineCount={}", resolvedLines.size());
            return List.of();
        }
        ResolvedOrderLine current = resolvedLines.get(0);
        if (current.line().sourcePreference() != AliExpressSourcePreference.ALLOW_BACKUP) {
            return List.of();
        }

        Optional<AcquisitionCost> currentCost = acquisitionCost(order, current);
        if (currentCost.isEmpty()) {
            log.warn(
                    "AliExpress fallback skipped because current source freight cannot be compared localProductId={} sourceId={}",
                    current.line().localProductId().value(),
                    current.source().sourceId()
            );
            return List.of();
        }

        ProductSourcingStrategy strategy = sourcingStrategyRepository
                .findByLocalProductId(current.line().localProductId())
                .orElseThrow(() -> new MissingProductAliExpressMappingException(current.line().localProductId()));
        return strategy.enabledSourcesByPriority().stream()
                .filter(source -> source.type() == AliExpressSourceType.BACKUP)
                .filter(source -> source.priority() > current.source().priority())
                .map(source -> new ResolvedOrderLine(current.line(), source))
                .filter(candidate -> fallbackDoesNotCostMore(order, currentCost.orElseThrow(), candidate))
                .toList();
    }

    private boolean fallbackDoesNotCostMore(
            DropshippingOrder order,
            AcquisitionCost currentCost,
            ResolvedOrderLine candidate
    ) {
        Optional<AcquisitionCost> candidateCost = acquisitionCost(order, candidate);
        if (candidateCost.isEmpty()) {
            return false;
        }
        AcquisitionCost backup = candidateCost.orElseThrow();
        boolean comparable = currentCost.productCurrency().equalsIgnoreCase(backup.productCurrency())
                && currentCost.freightCurrency().equalsIgnoreCase(backup.freightCurrency());
        // Sum amounts only in one currency. Without an FX rate, accepting a
        // higher component because another is lower would invent a conversion.
        boolean sameCurrency = currentCost.productCurrency().equalsIgnoreCase(currentCost.freightCurrency());
        boolean accepted = comparable && (sameCurrency
                ? backup.productAmount().add(backup.freightAmount()).compareTo(currentCost.productAmount().add(currentCost.freightAmount())) <= 0
                : backup.productAmount().compareTo(currentCost.productAmount()) <= 0
                    && backup.freightAmount().compareTo(currentCost.freightAmount()) <= 0);
        if (!accepted) {
            log.warn("AliExpress backup rejected by total cost guard localProductId={} sourceId={}",
                    candidate.line().localProductId().value(), candidate.source().sourceId());
        }
        return accepted;
    }

    private Optional<AcquisitionCost> acquisitionCost(DropshippingOrder order, ResolvedOrderLine resolved) {
        try {
            ProductShippingOptionsSnapshot snapshot = getCachedShippingOptions(
                    resolved.line().localProductId(),
                    resolved.source().sourceId(),
                    order.shippingAddress().countryIsoCode(),
                    resolved.line().quantity()
            );
            String serviceName = logisticsServiceName(
                    order.logisticsServiceName(), resolved.source().logisticsServiceName());
            AliExpressShippingOption option = serviceName == null
                    ? snapshot.defaultOption()
                    : snapshot.options().stream()
                    .filter(this::successfulShippingOption)
                    .filter(candidate -> serviceName.equals(candidate.serviceName()))
                    .findFirst()
                    .orElse(null);
            if (option == null || option.freightAmount() == null || option.freightAmount().signum() < 0
                    || option.freightCurrency() == null || option.freightCurrency().isBlank()
                    || snapshot.unitCostAmount() == null || snapshot.unitCostAmount().signum() < 0
                    || snapshot.unitCostCurrency() == null || snapshot.unitCostCurrency().isBlank()
                    || snapshot.refreshedAt().isBefore(Instant.now().minusSeconds(24 * 3600))) {
                return Optional.empty();
            }
            return Optional.of(new AcquisitionCost(
                    snapshot.unitCostAmount().multiply(BigDecimal.valueOf(resolved.line().quantity())),
                    snapshot.unitCostCurrency().trim(), option.freightAmount(), option.freightCurrency().trim()));
        } catch (RuntimeException exception) {
            log.warn(
                    "AliExpress freight comparison failed localProductId={} sourceId={} exceptionType={}",
                    resolved.line().localProductId().value(),
                    resolved.source().sourceId(),
                    exception.getClass().getSimpleName()
            );
            return Optional.empty();
        }
    }

    private boolean successfulShippingOption(AliExpressShippingOption option) {
        return option.errorCode() == null || option.errorCode().isBlank() || "0".equals(option.errorCode());
    }

    private record ResolvedOrderLine(DropshippingOrderLine line, AliExpressSourceCandidate source) {
    }

    private record AcquisitionCost(BigDecimal productAmount, String productCurrency, BigDecimal freightAmount, String freightCurrency) {
    }

    private String resolveExternalOrderId(String requestedExternalOrderId) {
        if (requestedExternalOrderId == null || requestedExternalOrderId.isBlank()) {
            throw new IllegalArgumentException("externalOrderId is required for financial idempotency");
        }
        return requestedExternalOrderId.trim();
    }

    private String orderFingerprint(DropshippingOrder order) {
        StringBuilder canonical = new StringBuilder();
        appendFingerprint(canonical, order.shippingAddress().fullName());
        appendFingerprint(canonical, order.shippingAddress().phoneNumber());
        appendFingerprint(canonical, order.shippingAddress().email());
        appendFingerprint(canonical, order.shippingAddress().countryIsoCode());
        appendFingerprint(canonical, order.shippingAddress().province());
        appendFingerprint(canonical, order.shippingAddress().city());
        appendFingerprint(canonical, order.shippingAddress().addressLine1());
        appendFingerprint(canonical, order.shippingAddress().addressLine2());
        appendFingerprint(canonical, order.shippingAddress().zipCode());
        appendFingerprint(canonical, order.logisticsServiceName());
        for (DropshippingOrderLine line : order.lines()) {
            appendFingerprint(canonical, line.localProductId().value());
            appendFingerprint(canonical, String.valueOf(line.quantity()));
            appendFingerprint(canonical, line.sourcePreference().name());
            appendFingerprint(canonical, String.valueOf(line.sourceId()));
        }
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256")
                    .digest(canonical.toString().getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException exception) {
            throw new IllegalStateException("SHA-256 is unavailable", exception);
        }
    }

    private void appendFingerprint(StringBuilder target, String value) {
        String normalized = value == null ? "" : value.trim();
        target.append(normalized.length()).append(':').append(normalized).append('|');
    }

    private long elapsedMillis(long startedAt) {
        return (System.nanoTime() - startedAt) / 1_000_000;
    }

    private AliExpressSourceCandidate selectSource(
            LocalProductId localProductId,
            AliExpressSourcePreference preference,
            Long sourceId
    ) {
        ProductSourcingStrategy strategy = sourcingStrategyRepository.findByLocalProductId(localProductId)
                .orElseThrow(() -> new MissingProductAliExpressMappingException(localProductId));

        if (preference == AliExpressSourcePreference.FORCE_SOURCE) {
            return sourcingStrategyRepository.findSource(localProductId, sourceId)
                    .filter(AliExpressSourceCandidate::enabled)
                    .orElseThrow(() -> new AliExpressSourceSelectionException(localProductId, "forced source is missing or disabled"));
        }

        AliExpressSourceCandidate primary = strategy.primarySource();
        if (primary.enabled()) {
            return primary;
        }

        if (preference == AliExpressSourcePreference.PRIMARY_ONLY) {
            throw new AliExpressSourceSelectionException(localProductId, "primary source is disabled");
        }

        return strategy.enabledSourcesByPriority().stream()
                .filter(source -> source.type() == AliExpressSourceType.BACKUP)
                .findFirst()
                .orElseThrow(() -> new AliExpressSourceSelectionException(localProductId, "no enabled backup source is available"));
    }

    private String logisticsServiceName(String orderLevelLogisticsServiceName, String sourceLogisticsServiceName) {
        if (orderLevelLogisticsServiceName != null && !orderLevelLogisticsServiceName.isBlank()) {
            return orderLevelLogisticsServiceName;
        }
        return sourceLogisticsServiceName;
    }

    public AliExpressOrderStatus getOrderStatus(String aliExpressOrderId) {
        return aliExpressDropshippingPort.getOrderStatus(aliExpressOrderId);
    }

    public ShipmentTracking getTracking(String aliExpressOrderId) {
        return aliExpressDropshippingPort.getTracking(aliExpressOrderId);
    }

    public ShipmentTracking getTracking(String aliExpressOrderId, String countryIsoCode) {
        return aliExpressDropshippingPort.getTracking(aliExpressOrderId, countryIsoCode);
    }

    public void validateProductSource(AliExpressProductId productId, AliExpressSkuId skuId) {
        aliExpressDropshippingPort.validateProductSource(productId, skuId);
    }

    public List<AliExpressSkuVariant> getProductVariants(AliExpressProductId productId) {
        return aliExpressDropshippingPort.getProductVariants(productId);
    }

    /** Warianty z ceną i dostępnością dla kraju dostawy klienta (rynek sklepu). */
    public List<AliExpressSkuVariant> getProductVariants(AliExpressProductId productId, String shipToCountryIsoCode) {
        return aliExpressDropshippingPort.getProductVariants(productId, normalizeCountry(shipToCountryIsoCode));
    }

    public dev.aidropshipping.aliexpressexchange.domain.model.AliExpressProductDetails getProductDetails(AliExpressProductId productId) {
        return aliExpressDropshippingPort.getProductDetails(productId);
    }

    public List<AliExpressShippingOption> getProductShippingOptions(
            AliExpressProductId productId, AliExpressSkuId skuId, int quantity, String countryIsoCode
    ) {
        return aliExpressDropshippingPort.getShippingOptions(productId, skuId, quantity, normalizeCountry(countryIsoCode));
    }

    public List<AliExpressShippingOption> getProductShippingOptions(AliExpressProductId productId,
            AliExpressSkuId skuId, int quantity, String countryIsoCode, String shipFromCountryIsoCode) {
        return aliExpressDropshippingPort.getShippingOptions(productId,skuId,quantity,
                normalizeCountry(countryIsoCode),normalizeCountry(shipFromCountryIsoCode));
    }

    public List<AliExpressDeliveryOption> getProductDeliveryOptions(
            AliExpressProductId productId, AliExpressSkuId skuId, int quantity, String countryIsoCode
    ) {
        return aliExpressDropshippingPort.getDeliveryOptions(productId, skuId, quantity, normalizeCountry(countryIsoCode));
    }

    public List<AliExpressAddressNode> getAddressProvinces(String countryIsoCode) {
        return aliExpressDropshippingPort.getAddressProvinces(normalizeCountry(countryIsoCode));
    }

    public List<AliExpressAddressNode> getAddressCities(String countryIsoCode, String provinceId) {
        return aliExpressDropshippingPort.getAddressCities(normalizeCountry(countryIsoCode), provinceId);
    }

    private void updateDefaultLogisticsServiceName(
            AliExpressSourceCandidate source,
            ProductShippingOptionsSnapshot snapshot
    ) {
        AliExpressShippingOption defaultOption = snapshot.defaultOption();
        if (defaultOption == null) {
            log.debug(
                    "AliExpress shipping options have no successful default localProductId={} sourceId={}",
                    source.localProductId().value(),
                    source.sourceId()
            );
            return;
        }
        boolean currentIsAvailable = snapshot.options().stream()
                .anyMatch(option -> defaultOptionMatches(source.logisticsServiceName(), option));
        if (currentIsAvailable) {
            log.debug(
                    "AliExpress source default logistics service still available localProductId={} sourceId={} service={}",
                    source.localProductId().value(),
                    source.sourceId(),
                    source.logisticsServiceName()
            );
            return;
        }
        log.info(
                "Updating AliExpress source default logistics service localProductId={} sourceId={} previousService={} newService={}",
                source.localProductId().value(),
                source.sourceId(),
                source.logisticsServiceName(),
                defaultOption.serviceName()
        );
        saveProductSource(new AliExpressSourceCandidate(
                source.sourceId(),
                source.localProductId(),
                source.type(),
                source.priority(),
                source.aliExpressProductId(),
                source.aliExpressSkuId(),
                defaultOption.serviceName(),
                source.enabled(),
                source.notes()
        ));
    }

    private boolean defaultOptionMatches(String logisticsServiceName, AliExpressShippingOption option) {
        return logisticsServiceName != null
                && !logisticsServiceName.isBlank()
                && logisticsServiceName.equals(option.serviceName())
                && (option.errorCode() == null || option.errorCode().isBlank() || "0".equals(option.errorCode()));
    }

    private String normalizeCountry(String countryIsoCode) {
        if (countryIsoCode == null || countryIsoCode.isBlank()) {
            throw new IllegalArgumentException("Country ISO code is required");
        }
        return countryIsoCode.trim().toUpperCase();
    }
}
