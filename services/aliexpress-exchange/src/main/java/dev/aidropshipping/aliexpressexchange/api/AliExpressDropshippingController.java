package dev.aidropshipping.aliexpressexchange.api;

import jakarta.validation.Valid;
import jakarta.validation.constraints.Email;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Positive;
import jakarta.validation.constraints.Size;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpHeaders;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.validation.annotation.Validated;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import dev.aidropshipping.aliexpressexchange.domain.model.AliExpressAddressNode;
import dev.aidropshipping.aliexpressexchange.domain.model.AliExpressOrderStatus;
import dev.aidropshipping.aliexpressexchange.domain.model.AliExpressProductId;
import dev.aidropshipping.aliexpressexchange.domain.model.AliExpressShippingOption;
import dev.aidropshipping.aliexpressexchange.domain.model.AliExpressSkuId;
import dev.aidropshipping.aliexpressexchange.domain.model.AliExpressSkuVariant;
import dev.aidropshipping.aliexpressexchange.domain.model.AliExpressSourceCandidate;
import dev.aidropshipping.aliexpressexchange.domain.model.AliExpressSourcePreference;
import dev.aidropshipping.aliexpressexchange.domain.model.AliExpressSourceType;
import dev.aidropshipping.aliexpressexchange.domain.model.CustomerShippingAddress;
import dev.aidropshipping.aliexpressexchange.domain.model.DropshippingOrder;
import dev.aidropshipping.aliexpressexchange.domain.model.DropshippingOrderLine;
import dev.aidropshipping.aliexpressexchange.domain.model.LocalProductId;
import dev.aidropshipping.aliexpressexchange.domain.model.PlacedAliExpressOrder;
import dev.aidropshipping.aliexpressexchange.domain.model.ProductAliExpressMapping;
import dev.aidropshipping.aliexpressexchange.domain.model.ProductShippingOptionsSnapshot;
import dev.aidropshipping.aliexpressexchange.domain.model.ProductSourcingStrategy;
import dev.aidropshipping.aliexpressexchange.domain.model.ShipmentTracking;
import dev.aidropshipping.aliexpressexchange.domain.port.AliExpressOAuthPort;
import dev.aidropshipping.aliexpressexchange.domain.service.AliExpressOAuthTokenService;
import dev.aidropshipping.aliexpressexchange.domain.service.DropshippingFulfillmentService;
import dev.aidropshipping.aliexpressexchange.infrastructure.aliexpress.AliExpressApiProperties;
import dev.aidropshipping.aliexpressexchange.infrastructure.aliexpress.AliExpressImageSearchService;
import dev.aidropshipping.aliexpressexchange.infrastructure.aliexpress.AliExpressTextSearchService;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

@Validated
@RestController
@RequiredArgsConstructor
@RequestMapping("/api/aliexpress")
class AliExpressDropshippingController {

    private final DropshippingFulfillmentService fulfillmentService;
    private final AliExpressOAuthPort oAuthPort;
    private final AliExpressOAuthTokenService oAuthTokenService;
    private final AliExpressApiProperties apiProperties;
    private final AliExpressOAuthAuthorizationProperties oAuthAuthorizationProperties;
    private final AliExpressOAuthStateStore oAuthStateStore;
    private final AliExpressImageSearchService imageSearchService;
    private final AliExpressTextSearchService textSearchService;

    @PostMapping("/image-search")
    Map<String, Object> imageSearch(@RequestBody Map<String, Object> body) {
        try {
            return imageSearchService.search(
                    String.valueOf(body.getOrDefault("imageBase64", "")),
                    body.get("productCount") instanceof Number count ? count.intValue() : 30,
                    body.get("sort") instanceof String sort ? sort : null
            );
        } catch (IllegalArgumentException exception) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, exception.getMessage(), exception);
        }
    }

    @PostMapping("/text-search")
    Map<String, Object> textSearch(@RequestBody Map<String, Object> body) {
        try {
            return textSearchService.search(
                    String.valueOf(body.getOrDefault("keyword", "")),
                    body.get("productCount") instanceof Number count ? count.intValue() : 20,
                    body.get("page") instanceof Number page ? page.intValue() : 1
            );
        } catch (IllegalArgumentException exception) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, exception.getMessage(), exception);
        }
    }

    @GetMapping("/oauth/authorize")
    ResponseEntity<Map<String,Object>> oauthAuthorize(@RequestParam(defaultValue = "true") boolean forceAuth) {
        String state = oAuthStateStore.issue();
        String redirectUrl = oAuthAuthorizationProperties.authorizeUrl()
                + "?response_type=code&force_auth=" + forceAuth
                + "&redirect_uri=" + encodeQueryValue(oAuthAuthorizationProperties.callbackUrl())
                + "&client_id=" + encodeQueryValue(apiProperties.appKey())
                + "&state=" + encodeQueryValue(state);
        return ResponseEntity.ok().header(HttpHeaders.CACHE_CONTROL,"no-store")
                .body(Map.of("authorizationUrl",redirectUrl,"expiresIn",AliExpressOAuthStateStore.TTL_SECONDS));
    }

    private String encodeQueryValue(String value) {
        return URLEncoder.encode(value == null ? "" : value, StandardCharsets.UTF_8);
    }

    @GetMapping("/oauth/callback")
    ResponseEntity<Map<String,Object>> oauthCallback(
            @RequestParam @NotBlank String code,
            @RequestParam(required = false) String state
    ) {
        // Consumed in its own transaction before the provider call. An HTTP
        // replay must never exchange another code or replace the active account.
        oAuthStateStore.consume(state);
        try {
            oAuthTokenService.store(oAuthPort.exchangeAuthorizationCode(code));
        } catch (RuntimeException exception) {
            // Provider exception messages may include a token endpoint URL.
            throw new dev.aidropshipping.aliexpressexchange.infrastructure.aliexpress.AliExpressApiException(
                    "Nie udało się zakończyć autoryzacji AliExpress. Rozpocznij połączenie z panelu ponownie.");
        }
        return ResponseEntity.ok().header(HttpHeaders.CACHE_CONTROL,"no-store").header("Referrer-Policy","no-referrer")
                .body(Map.of("status","ACCOUNT_CONNECTED","message","Konto AliExpress połączone. Możesz wrócić do panelu."));
    }

    @PostMapping("/product-mappings")
    ProductMappingResponse mapProduct(@Valid @RequestBody ProductMappingRequest request) {
        ProductAliExpressMapping mapping = fulfillmentService.mapProductToAliExpress(new ProductAliExpressMapping(
                new LocalProductId(request.localProductId()),
                new AliExpressProductId(request.aliExpressProductId()),
                new AliExpressSkuId(request.aliExpressSkuId())
        ));

        return ProductMappingResponse.from(mapping);
    }

    @PostMapping("/product-sources/validate")
    Map<String, Object> validateProductSource(@Valid @RequestBody ProductSourceValidationRequest request) {
        fulfillmentService.validateProductSource(
                new AliExpressProductId(request.aliExpressProductId()),
                new AliExpressSkuId(request.aliExpressSkuId())
        );
        return Map.of("status", "VALID");
    }

    @GetMapping("/products/{aliExpressProductId}/variants")
    ProductVariantsResponse productVariants(
            @PathVariable @NotBlank @Pattern(regexp = "\\d+", message = "must contain only digits") String aliExpressProductId
    ) {
        List<AliExpressSkuVariant> variants = fulfillmentService.getProductVariants(new AliExpressProductId(aliExpressProductId));
        return new ProductVariantsResponse(
                aliExpressProductId,
                variants.stream().map(SkuVariantResponse::from).toList()
        );
    }

    @GetMapping("/products/{aliExpressProductId}/details")
    dev.aidropshipping.aliexpressexchange.domain.model.AliExpressProductDetails productDetails(
            @PathVariable @NotBlank @Pattern(regexp = "\\d{10,18}") String aliExpressProductId
    ) {
        return fulfillmentService.getProductDetails(new AliExpressProductId(aliExpressProductId));
    }

    @GetMapping("/products/{aliExpressProductId}/variants/{skuId}/shipping-options")
    List<ShippingOptionResponse> productShippingOptions(
            @PathVariable @NotBlank @Pattern(regexp = "\\d+", message = "must contain only digits") String aliExpressProductId,
            @PathVariable @NotBlank @Pattern(regexp = "\\d+", message = "must contain only digits") String skuId,
            @RequestParam(defaultValue = "PL") @Pattern(regexp = "^[A-Z]{2}$") String countryIsoCode,
            @RequestParam(defaultValue = "1") @Min(1) @Max(20) int quantity,
            @RequestParam(defaultValue = "CN") @Pattern(regexp = "^[A-Z]{2}$") String shipFromCountryIsoCode
    ) {
        var product = new AliExpressProductId(aliExpressProductId);
        var sku = new AliExpressSkuId(skuId);
        var options = "CN".equals(shipFromCountryIsoCode)
                ? fulfillmentService.getProductShippingOptions(product, sku, quantity, countryIsoCode)
                : fulfillmentService.getProductShippingOptions(product, sku, quantity, countryIsoCode, shipFromCountryIsoCode);
        return options.stream().map(ShippingOptionResponse::from).toList();
    }

    /** Terminy dostawy SKU w dniach jak na stronie oferty (aliexpress.ds.freight.query) — do wyboru dostawcy w panelu. */
    @GetMapping("/products/{aliExpressProductId}/variants/{skuId}/delivery-options")
    List<dev.aidropshipping.aliexpressexchange.domain.model.AliExpressDeliveryOption> productDeliveryOptions(
            @PathVariable @NotBlank @Pattern(regexp = "\\d+", message = "must contain only digits") String aliExpressProductId,
            @PathVariable @NotBlank @Pattern(regexp = "\\d+", message = "must contain only digits") String skuId,
            @RequestParam(defaultValue = "PL") @Pattern(regexp = "^[A-Z]{2}$") String countryIsoCode,
            @RequestParam(defaultValue = "1") @Min(1) @Max(20) int quantity
    ) {
        return fulfillmentService.getProductDeliveryOptions(
                new AliExpressProductId(aliExpressProductId), new AliExpressSkuId(skuId), quantity, countryIsoCode);
    }

    /** Cena i dostępność SKU oraz dostawa dla kraju klienta (rynek sklepu), bez zmiany dotychczasowych endpointów. */
    @GetMapping("/products/{aliExpressProductId}/variants/{skuId}/market-quote")
    MarketQuoteResponse productMarketQuote(
            @PathVariable @NotBlank @Pattern(regexp = "\\d+", message = "must contain only digits") String aliExpressProductId,
            @PathVariable @NotBlank @Pattern(regexp = "\\d+", message = "must contain only digits") String skuId,
            @RequestParam @NotBlank @Pattern(regexp = "^[A-Z]{2}$", message = "must be an ISO-3166 alpha-2 code") String countryIsoCode,
            @RequestParam(defaultValue = "1") @Min(1) @Max(20) int quantity,
            @RequestParam(defaultValue = "CN") @Pattern(regexp = "^[A-Z]{2}$") String shipFromCountryIsoCode
    ) {
        var product = new AliExpressProductId(aliExpressProductId);
        var sku = new AliExpressSkuId(skuId);
        var variant = fulfillmentService.getProductVariants(product, countryIsoCode).stream()
                .filter(v -> skuId.equals(v.skuId())).findFirst().orElse(null);
        List<ShippingOptionResponse> options = List.of();
        String shippingError = null;
        try {
            var quoted = "CN".equals(shipFromCountryIsoCode)
                    ? fulfillmentService.getProductShippingOptions(product, sku, quantity, countryIsoCode)
                    : fulfillmentService.getProductShippingOptions(product, sku, quantity, countryIsoCode, shipFromCountryIsoCode);
            options = quoted.stream().map(ShippingOptionResponse::from).toList();
        } catch (dev.aidropshipping.aliexpressexchange.infrastructure.aliexpress.AliExpressApiException exception) {
            // Odmowa wyceny trasy przez AliExpress (np. brak dostawy do kraju) to jawny wynik, nie podmiana kraju.
            shippingError = exception.getMessage();
        }
        return new MarketQuoteResponse(countryIsoCode, shipFromCountryIsoCode, aliExpressProductId, skuId, quantity,
                variant != null, variant == null ? null : variant.saleable(), variant == null ? null : variant.stock(),
                variant == null ? null : variant.offerSalePrice(), variant == null ? null : variant.currency(),
                options, shippingError, java.time.Instant.now());
    }

    @GetMapping("/addresses/provinces")
    AddressNodesResponse addressProvinces(
            @RequestParam @NotBlank @Pattern(regexp = "^[A-Z]{2}$", message = "must be an ISO-3166 alpha-2 code") String countryIsoCode
    ) {
        List<AliExpressAddressNode> nodes = fulfillmentService.getAddressProvinces(countryIsoCode);
        return new AddressNodesResponse(countryIsoCode, null, nodes.stream().map(AddressNodeResponse::from).toList());
    }

    @GetMapping("/addresses/cities")
    AddressNodesResponse addressCities(
            @RequestParam @NotBlank @Pattern(regexp = "^[A-Z]{2}$", message = "must be an ISO-3166 alpha-2 code") String countryIsoCode,
            @RequestParam @NotBlank @Pattern(regexp = "\\d+", message = "must contain only digits") String provinceId
    ) {
        List<AliExpressAddressNode> nodes = fulfillmentService.getAddressCities(countryIsoCode, provinceId);
        return new AddressNodesResponse(countryIsoCode, provinceId, nodes.stream().map(AddressNodeResponse::from).toList());
    }

    @GetMapping("/product-sourcing")
    List<ProductSourcingStrategyResponse> productSourcingStrategies() {
        return fulfillmentService.getProductSourcingStrategies().stream()
                .map(ProductSourcingStrategyResponse::from)
                .toList();
    }

    @GetMapping("/product-sourcing/{localProductId}")
    ProductSourcingStrategyResponse productSourcingStrategy(
            @PathVariable @NotBlank @Size(max = 128) String localProductId
    ) {
        return ProductSourcingStrategyResponse.from(fulfillmentService.getProductSourcingStrategy(new LocalProductId(localProductId)));
    }

    @PutMapping("/product-sourcing/{localProductId}")
    ProductSourcingStrategyResponse saveProductSourcingStrategy(
            @PathVariable @NotBlank @Size(max = 128) String localProductId,
            @Valid @RequestBody ProductSourcingStrategyRequest request
    ) {
        ProductSourcingStrategy strategy = new ProductSourcingStrategy(
                new LocalProductId(localProductId),
                request.sources().stream()
                        .map(source -> source.toDomain(new LocalProductId(localProductId), source.sourceId()))
                        .toList()
        );
        return ProductSourcingStrategyResponse.from(fulfillmentService.saveProductSourcingStrategy(strategy));
    }

    @PostMapping("/product-sourcing/{localProductId}/sources")
    ProductSourceResponse addProductSource(
            @PathVariable @NotBlank @Size(max = 128) String localProductId,
            @Valid @RequestBody ProductSourceRequest request
    ) {
        AliExpressSourceCandidate saved = fulfillmentService.saveProductSource(request.toDomain(new LocalProductId(localProductId), null));
        return ProductSourceResponse.from(saved);
    }

    @PatchMapping("/product-sourcing/{localProductId}/sources/{sourceId}")
    ProductSourceResponse updateProductSource(
            @PathVariable @NotBlank @Size(max = 128) String localProductId,
            @PathVariable @Positive Long sourceId,
            @Valid @RequestBody ProductSourceRequest request
    ) {
        AliExpressSourceCandidate saved = fulfillmentService.saveProductSource(request.toDomain(new LocalProductId(localProductId), sourceId));
        return ProductSourceResponse.from(saved);
    }

    @DeleteMapping("/product-sourcing/{localProductId}/sources/{sourceId}")
    Map<String, Object> deleteProductSource(
            @PathVariable @NotBlank @Size(max = 128) String localProductId,
            @PathVariable @Positive Long sourceId
    ) {
        fulfillmentService.deleteProductSource(new LocalProductId(localProductId), sourceId);
        return Map.of("status", "DELETED");
    }

    @PostMapping("/product-sourcing/{localProductId}/sources/reorder")
    ProductSourcingStrategyResponse reorderProductSources(
            @PathVariable @NotBlank @Size(max = 128) String localProductId,
            @Valid @RequestBody ReorderSourcesRequest request
    ) {
        Map<Long, Integer> prioritiesBySourceId = request.sources().stream()
                .collect(java.util.stream.Collectors.toMap(ReorderSourceRequest::sourceId, ReorderSourceRequest::priority));
        return ProductSourcingStrategyResponse.from(fulfillmentService.reorderProductSources(
                new LocalProductId(localProductId),
                prioritiesBySourceId
        ));
    }

    @GetMapping("/product-sourcing/{localProductId}/sources/{sourceId}/shipping-options")
    ProductShippingOptionsResponse cachedShippingOptions(
            @PathVariable @NotBlank @Size(max = 128) String localProductId,
            @PathVariable @Positive Long sourceId,
            @RequestParam @NotBlank @Pattern(regexp = "^[A-Z]{2}$", message = "must be an ISO-3166 alpha-2 code") String countryIsoCode,
            @RequestParam(defaultValue = "1") @Min(1) @Max(100) int quantity
    ) {
        return ProductShippingOptionsResponse.from(fulfillmentService.getCachedShippingOptions(
                new LocalProductId(localProductId),
                sourceId,
                countryIsoCode,
                quantity
        ));
    }

    @PostMapping("/product-sourcing/{localProductId}/sources/{sourceId}/shipping-options")
    ProductShippingOptionsResponse refreshShippingOptions(
            @PathVariable @NotBlank @Size(max = 128) String localProductId,
            @PathVariable @Positive Long sourceId,
            @Valid @RequestBody ShippingOptionsRequest request
    ) {
        return ProductShippingOptionsResponse.from(fulfillmentService.refreshShippingOptions(
                new LocalProductId(localProductId),
                sourceId,
                request.countryIsoCode(),
                request.quantity()
        ));
    }

    @PostMapping("/orders")
    PlaceOrderResponse placeOrder(@Valid @RequestBody PlaceOrderRequest request) {
        PlacedAliExpressOrder placedOrder = fulfillmentService.placeAliExpressOrder(request.toDomain());
        return new PlaceOrderResponse(placedOrder.aliExpressOrderId());
    }

    @GetMapping("/orders/{aliExpressOrderId}/status")
    AliExpressOrderStatus orderStatus(@PathVariable @NotBlank @Size(max = 128) String aliExpressOrderId) {
        return fulfillmentService.getOrderStatus(aliExpressOrderId);
    }

    @GetMapping("/orders/{aliExpressOrderId}/tracking")
    ShipmentTracking tracking(
            @PathVariable @NotBlank @Size(max = 128) String aliExpressOrderId,
            @RequestParam(required = false) @Pattern(regexp = "^[A-Za-z]{2}$") String countryIsoCode
    ) {
        return fulfillmentService.getTracking(aliExpressOrderId, countryIsoCode);
    }

    record ProductMappingRequest(
            @NotBlank @Size(max = 128) String localProductId,
            @NotBlank @Pattern(regexp = "\\d+", message = "must contain only digits") String aliExpressProductId,
            @NotBlank @Pattern(regexp = "\\d+", message = "must contain only digits") String aliExpressSkuId
    ) {
    }

    record ProductMappingResponse(
            String localProductId,
            String aliExpressProductId,
            String aliExpressSkuId
    ) {

        static ProductMappingResponse from(ProductAliExpressMapping mapping) {
            return new ProductMappingResponse(
                    mapping.localProductId().value(),
                    mapping.aliExpressProductId().value(),
                    mapping.aliExpressSkuId().value()
            );
        }
    }

    record ProductSourceValidationRequest(
            @NotBlank @Pattern(regexp = "\\d+", message = "must contain only digits") String aliExpressProductId,
            @NotBlank @Pattern(regexp = "\\d+", message = "must contain only digits") String aliExpressSkuId
    ) {
    }

    record ProductVariantsResponse(String aliExpressProductId, List<SkuVariantResponse> variants) {
    }

    record SkuVariantResponse(
            String skuId,
            String skuAttr,
            String label,
            Integer stock,
            Boolean saleable,
            String imageUrl,
            java.math.BigDecimal offerSalePrice,
            String currency
    ) {

        static SkuVariantResponse from(AliExpressSkuVariant variant) {
            return new SkuVariantResponse(
                    variant.skuId(),
                    variant.skuAttr(),
                    variant.label(),
                    variant.stock(),
                    variant.saleable(),
                    variant.imageUrl(),
                    variant.offerSalePrice(),
                    variant.currency()
            );
        }
    }

    record AddressNodesResponse(String countryIsoCode, String provinceId, List<AddressNodeResponse> nodes) {
    }

    record AddressNodeResponse(String id, String name) {

        static AddressNodeResponse from(AliExpressAddressNode node) {
            return new AddressNodeResponse(node.id(), node.name());
        }
    }

    record ProductSourcingStrategyRequest(
            @NotEmpty @Size(max = 20) List<@NotNull @Valid ProductSourceRequest> sources
    ) {
    }

    record ProductSourceRequest(
            Long sourceId,
            @NotNull AliExpressSourceType type,
            @Positive int priority,
            @NotBlank @Pattern(regexp = "\\d+", message = "must contain only digits") String aliExpressProductId,
            @NotBlank @Pattern(regexp = "\\d+", message = "must contain only digits") String aliExpressSkuId,
            @Size(max = 128) String logisticsServiceName,
            Boolean enabled,
            @Size(max = 2000) String notes
    ) {

        AliExpressSourceCandidate toDomain(LocalProductId localProductId, Long sourceIdOverride) {
            return new AliExpressSourceCandidate(
                    sourceIdOverride == null ? sourceId : sourceIdOverride,
                    localProductId,
                    type,
                    priority,
                    new AliExpressProductId(aliExpressProductId),
                    new AliExpressSkuId(aliExpressSkuId),
                    logisticsServiceName,
                    enabled == null || enabled,
                    notes
            );
        }
    }

    record ReorderSourcesRequest(@NotEmpty @Size(max = 20) List<@NotNull @Valid ReorderSourceRequest> sources) {
    }

    record ReorderSourceRequest(@NotNull @Positive Long sourceId, @Positive int priority) {
    }

    record ShippingOptionsRequest(
            @NotBlank @Pattern(regexp = "^[A-Z]{2}$", message = "must be an ISO-3166 alpha-2 code") String countryIsoCode,
            @Min(1) @Max(100) int quantity
    ) {
    }

    record ProductShippingOptionsResponse(
            Long sourceId,
            String localProductId,
            String aliExpressProductId,
            String aliExpressSkuId,
            String countryIsoCode,
            int quantity,
            String refreshedAt,
            List<ShippingOptionResponse> options,
            java.math.BigDecimal unitCostAmount,
            String unitCostCurrency
    ) {

        static ProductShippingOptionsResponse from(ProductShippingOptionsSnapshot snapshot) {
            return new ProductShippingOptionsResponse(
                    snapshot.sourceId(),
                    snapshot.localProductId().value(),
                    snapshot.aliExpressProductId().value(),
                    snapshot.aliExpressSkuId().value(),
                    snapshot.countryIsoCode(),
                    snapshot.quantity(),
                    snapshot.refreshedAt().toString(),
                    snapshot.options().stream().map(ShippingOptionResponse::from).toList(),
                    snapshot.unitCostAmount(),
                    snapshot.unitCostCurrency()
            );
        }
    }

    record MarketQuoteResponse(
            String countryIsoCode,
            String shipFromCountryIsoCode,
            String aliExpressProductId,
            String skuId,
            int quantity,
            boolean skuFound,
            Boolean saleable,
            Integer stock,
            java.math.BigDecimal offerSalePrice,
            String currency,
            List<ShippingOptionResponse> shippingOptions,
            String shippingError,
            java.time.Instant checkedAt
    ) {
    }

    record ShippingOptionResponse(
            String serviceName,
            String estimatedDeliveryTime,
            java.math.BigDecimal freightAmount,
            String freightCurrency,
            String errorCode,
            String errorDescription
    ) {

        static ShippingOptionResponse from(AliExpressShippingOption option) {
            return new ShippingOptionResponse(
                    option.serviceName(),
                    option.estimatedDeliveryTime(),
                    option.freightAmount(),
                    option.freightCurrency(),
                    option.errorCode(),
                    option.errorDescription()
            );
        }
    }

    record ProductSourcingStrategyResponse(String localProductId, List<ProductSourceResponse> sources) {

        static ProductSourcingStrategyResponse from(ProductSourcingStrategy strategy) {
            return new ProductSourcingStrategyResponse(
                    strategy.localProductId().value(),
                    strategy.sources().stream().map(ProductSourceResponse::from).toList()
            );
        }
    }

    record ProductSourceResponse(
            Long sourceId,
            String type,
            int priority,
            String aliExpressProductId,
            String aliExpressSkuId,
            String logisticsServiceName,
            boolean enabled,
            String notes
    ) {

        static ProductSourceResponse from(AliExpressSourceCandidate source) {
            return new ProductSourceResponse(
                    source.sourceId(),
                    source.type().name(),
                    source.priority(),
                    source.aliExpressProductId().value(),
                    source.aliExpressSkuId().value(),
                    source.logisticsServiceName(),
                    source.enabled(),
                    source.notes()
            );
        }
    }

    record PlaceOrderRequest(
            @NotBlank @Size(max = 128) String externalOrderId,
            @NotNull
            @Valid CustomerShippingAddressRequest shippingAddress,
            @NotEmpty @Size(max = 50) List<@NotNull @Valid OrderLineRequest> lines,
            @Size(max = 128)
            String logisticsServiceName
    ) {

        DropshippingOrder toDomain() {
            return new DropshippingOrder(
                    externalOrderId,
                    shippingAddress.toDomain(),
                    lines.stream()
                            .map(OrderLineRequest::toDomain)
                            .toList(),
                    logisticsServiceName
            );
        }
    }

    record PlaceOrderResponse(String aliExpressOrderId) {
    }

    record CustomerShippingAddressRequest(
            @NotBlank @Size(max = 120) String fullName,
            @NotBlank @Pattern(regexp = "^\\+?[0-9 .-]{7,32}$", message = "must be a valid phone number") String phoneNumber,
            @Email @Size(max = 254) String email,
            @NotBlank @Pattern(regexp = "^[A-Z]{2}$", message = "must be an ISO-3166 alpha-2 code") String countryIsoCode,
            @Size(max = 120) String province,
            @NotBlank @Size(max = 120) String city,
            @NotBlank @Size(max = 255) String addressLine1,
            @Size(max = 255) String addressLine2,
            @NotBlank @Size(max = 32) String zipCode
    ) {

        CustomerShippingAddress toDomain() {
            return new CustomerShippingAddress(
                    fullName,
                    phoneNumber,
                    email,
                    countryIsoCode,
                    province,
                    city,
                    addressLine1,
                    addressLine2,
                    zipCode
            );
        }
    }

    record OrderLineRequest(
            @NotBlank @Size(max = 128) String localProductId,
            @Positive int quantity,
            AliExpressSourcePreference sourcePreference,
            @Positive Long sourceId
    ) {

        OrderLineRequest(String localProductId, int quantity) {
            this(localProductId, quantity, null, null);
        }

        DropshippingOrderLine toDomain() {
            return new DropshippingOrderLine(new LocalProductId(localProductId), quantity, sourcePreference, sourceId);
        }
    }
}
