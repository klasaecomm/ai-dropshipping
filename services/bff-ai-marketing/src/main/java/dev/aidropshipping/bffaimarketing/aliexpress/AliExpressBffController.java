package dev.aidropshipping.bffaimarketing.aliexpress;

import jakarta.validation.Valid;
import jakarta.validation.constraints.AssertTrue;
import jakarta.validation.constraints.Email;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Positive;
import jakarta.validation.constraints.Size;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import lombok.RequiredArgsConstructor;
import org.springframework.core.ParameterizedTypeReference;
import org.springframework.http.HttpHeaders;
import org.springframework.http.ResponseEntity;
import org.springframework.validation.annotation.Validated;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@Validated
@RestController
@RequiredArgsConstructor
@RequestMapping("/bff/aliexpress")
class AliExpressBffController {

    private static final ParameterizedTypeReference<Map<String, Object>> MAP_RESPONSE =
            new ParameterizedTypeReference<>() {
            };
    private static final ParameterizedTypeReference<List<Map<String, Object>>> LIST_RESPONSE =
            new ParameterizedTypeReference<>() {
            };

    private final AliExpressExchangeClient client;

    @PostMapping("/image-search")
    Map<String, Object> imageSearch(
            @RequestHeader(HttpHeaders.AUTHORIZATION) @NotBlank String authorization,
            @RequestBody Map<String, Object> request) {
        return client.post(authorization, "/api/aliexpress/image-search", request, MAP_RESPONSE);
    }

    /** Wyszukiwanie ofert po słowach (aliexpress.ds.text.search): kandydaci do sprawdzenia, nie wybrany dostawca. */
    @PostMapping("/text-search")
    Map<String, Object> textSearch(
            @RequestHeader(HttpHeaders.AUTHORIZATION) @NotBlank String authorization,
            @RequestBody Map<String, Object> request) {
        return client.post(authorization, "/api/aliexpress/text-search", request, MAP_RESPONSE);
    }

    @GetMapping("/products/{aliExpressProductId}/variants")
    Map<String, Object> productVariants(
            @RequestHeader(HttpHeaders.AUTHORIZATION) @NotBlank String authorization,
            @PathVariable @Pattern(regexp = "\\d{10,18}") String aliExpressProductId) {
        return client.get(authorization,
                "/api/aliexpress/products/%s/variants".formatted(aliExpressProductId), MAP_RESPONSE);
    }

    @GetMapping("/products/{aliExpressProductId}/details")
    Map<String, Object> productDetails(
            @RequestHeader(HttpHeaders.AUTHORIZATION) @NotBlank String authorization,
            @PathVariable @Pattern(regexp = "\\d{10,18}") String aliExpressProductId) {
        return client.get(authorization,
                "/api/aliexpress/products/%s/details".formatted(aliExpressProductId), MAP_RESPONSE);
    }

    @GetMapping("/products/{aliExpressProductId}/variants/{skuId}/shipping-options")
    List<Map<String, Object>> productShippingOptions(
            @RequestHeader(HttpHeaders.AUTHORIZATION) @NotBlank String authorization,
            @PathVariable @Pattern(regexp = "\\d{10,18}") String aliExpressProductId,
            @PathVariable @Pattern(regexp = "\\d{10,20}") String skuId,
            @RequestParam(defaultValue = "PL") @Pattern(regexp = "^[A-Z]{2}$") String countryIsoCode,
            @RequestParam(defaultValue = "1") @Min(1) @Max(20) int quantity,
            @RequestParam(defaultValue = "CN") @Pattern(regexp = "^[A-Z]{2}$") String shipFromCountryIsoCode) {
        return client.get(authorization,
                "/api/aliexpress/products/%s/variants/%s/shipping-options?countryIsoCode=%s&quantity=%d"
                        .formatted(aliExpressProductId, skuId, countryIsoCode, quantity)
                        + ("CN".equals(shipFromCountryIsoCode) ? "" : "&shipFromCountryIsoCode=" + shipFromCountryIsoCode), LIST_RESPONSE);
    }

    /** Terminy dostawy w dniach jak na stronie oferty (aliexpress.ds.freight.query), do wyboru dostawcy w panelu. */
    @GetMapping("/products/{aliExpressProductId}/variants/{skuId}/delivery-options")
    List<Map<String, Object>> productDeliveryOptions(
            @RequestHeader(HttpHeaders.AUTHORIZATION) @NotBlank String authorization,
            @PathVariable @Pattern(regexp = "\\d{10,18}") String aliExpressProductId,
            @PathVariable @Pattern(regexp = "\\d{10,20}") String skuId,
            @RequestParam(defaultValue = "PL") @Pattern(regexp = "^[A-Z]{2}$") String countryIsoCode,
            @RequestParam(defaultValue = "1") @Min(1) @Max(20) int quantity) {
        return client.get(authorization,
                "/api/aliexpress/products/%s/variants/%s/delivery-options?countryIsoCode=%s&quantity=%d"
                        .formatted(aliExpressProductId, skuId, countryIsoCode, quantity), LIST_RESPONSE);
    }

    /** Rynek klienta: cena i dostępność SKU oraz opcje dostawy dla kraju klienta, bez domyślnego PL. */
    @GetMapping("/products/{aliExpressProductId}/variants/{skuId}/market-quote")
    Map<String, Object> productMarketQuote(
            @RequestHeader(HttpHeaders.AUTHORIZATION) @NotBlank String authorization,
            @PathVariable @Pattern(regexp = "\\d{10,18}") String aliExpressProductId,
            @PathVariable @Pattern(regexp = "\\d{10,20}") String skuId,
            @RequestParam @NotBlank @Pattern(regexp = "^[A-Z]{2}$", message = "must be an ISO-3166 alpha-2 code") String countryIsoCode,
            @RequestParam(defaultValue = "1") @Min(1) @Max(20) int quantity,
            @RequestParam(defaultValue = "CN") @Pattern(regexp = "^[A-Z]{2}$") String shipFromCountryIsoCode) {
        return client.get(authorization,
                "/api/aliexpress/products/%s/variants/%s/market-quote?countryIsoCode=%s&quantity=%d&shipFromCountryIsoCode=%s"
                        .formatted(aliExpressProductId, skuId, countryIsoCode, quantity, shipFromCountryIsoCode), MAP_RESPONSE);
    }
    private final AliExpressOrderReadModelService orderReadModelService;
    private final AliExpressProductMappingService productMappingService;
    private final AliExpressProductFulfillmentEventService fulfillmentEventService;

    @GetMapping("/oauth/authorize")
    ResponseEntity<Map<String,Object>> oauthAuthorize(@RequestHeader(HttpHeaders.AUTHORIZATION) @NotBlank String authorization) {
        Map<String,Object> upstream = client.get(authorization,"/api/aliexpress/oauth/authorize",MAP_RESPONSE);
        Object url = upstream.get("authorizationUrl");
        if (!(url instanceof String value) || value.isBlank()) {
            throw new IllegalStateException("AliExpress did not return an authorization URL");
        }
        return ResponseEntity.ok().header(HttpHeaders.CACHE_CONTROL,"no-store").body(Map.of("authorizationUrl",url,"expiresIn",upstream.getOrDefault("expiresIn",600)));
    }

    @PostMapping("/product-mappings")
    Map<String, Object> mapProduct(
            @RequestHeader(HttpHeaders.AUTHORIZATION) @NotBlank String authorization,
            @Valid @RequestBody ProductMappingRequest request) {
        return productMappingService.addMapping(authorization, request);
    }

    @PatchMapping("/product-mappings/{sourceId}")
    Map<String, Object> updateProductMapping(
            @RequestHeader(HttpHeaders.AUTHORIZATION) @NotBlank String authorization,
            @PathVariable @Positive long sourceId,
            @Valid @RequestBody ProductMappingPatchRequest request) {
        return productMappingService.updateMapping(authorization, sourceId, request);
    }

    @DeleteMapping("/product-mappings/{sourceId}")
    Map<String, Object> deleteProductMapping(
            @RequestHeader(HttpHeaders.AUTHORIZATION) @NotBlank String authorization,
            @PathVariable @Positive long sourceId) {
        return productMappingService.deleteMapping(authorization, sourceId);
    }

    @GetMapping("/lookup")
    ProductLookupResponse lookupProduct(
            @RequestHeader(HttpHeaders.AUTHORIZATION) @NotBlank String authorization,
            @RequestParam @NotBlank @Size(max = 2000) String url) {
        return productMappingService.lookup(authorization, url);
    }

    @GetMapping("/addresses/provinces")
    Map<String, Object> addressProvinces(
            @RequestHeader(HttpHeaders.AUTHORIZATION) @NotBlank String authorization,
            @RequestParam @NotBlank @Pattern(regexp = "^[A-Z]{2}$", message = "must be an ISO-3166 alpha-2 code") String countryIsoCode
    ) {
        return client.get(
                authorization,
                "/api/aliexpress/addresses/provinces?countryIsoCode=%s".formatted(countryIsoCode.trim()),
                MAP_RESPONSE
        );
    }

    @GetMapping("/addresses/cities")
    Map<String, Object> addressCities(
            @RequestHeader(HttpHeaders.AUTHORIZATION) @NotBlank String authorization,
            @RequestParam @NotBlank @Pattern(regexp = "^[A-Z]{2}$", message = "must be an ISO-3166 alpha-2 code") String countryIsoCode,
            @RequestParam @NotBlank @Pattern(regexp = "\\d+", message = "must contain only digits") String provinceId
    ) {
        return client.get(
                authorization,
                "/api/aliexpress/addresses/cities?countryIsoCode=%s&provinceId=%s"
                        .formatted(countryIsoCode.trim(), provinceId.trim()),
                MAP_RESPONSE
        );
    }

    @GetMapping("/product-sourcing")
    List<Map<String, Object>> productSourcingStrategies(
            @RequestHeader(HttpHeaders.AUTHORIZATION) @NotBlank String authorization) {
        return client.get(authorization, "/api/aliexpress/product-sourcing", LIST_RESPONSE);
    }

    @GetMapping("/product-sourcing/{localProductId}")
    Map<String, Object> productSourcingStrategy(
            @RequestHeader(HttpHeaders.AUTHORIZATION) @NotBlank String authorization,
            @PathVariable @NotBlank @Size(max = 128) String localProductId) {
        return client.get(
                authorization,
                "/api/aliexpress/product-sourcing/%s".formatted(localProductId),
                MAP_RESPONSE
        );
    }

    @PutMapping("/product-sourcing/{localProductId}")
    Map<String, Object> saveProductSourcingStrategy(
            @RequestHeader(HttpHeaders.AUTHORIZATION) @NotBlank String authorization,
            @PathVariable @NotBlank @Size(max = 128) String localProductId,
            @Valid @RequestBody ProductSourcingStrategyRequest request) {
        return client.put(
                authorization,
                "/api/aliexpress/product-sourcing/%s".formatted(localProductId),
                request.toUpstreamPayload(),
                MAP_RESPONSE
        );
    }

    @PostMapping("/product-sourcing/{localProductId}/sources")
    Map<String, Object> addProductSource(
            @RequestHeader(HttpHeaders.AUTHORIZATION) @NotBlank String authorization,
            @PathVariable @NotBlank @Size(max = 128) String localProductId,
            @Valid @RequestBody ProductSourceRequest request) {
        return client.post(
                authorization,
                "/api/aliexpress/product-sourcing/%s/sources".formatted(localProductId),
                request.toUpstreamPayload(),
                MAP_RESPONSE
        );
    }

    @PatchMapping("/product-sourcing/{localProductId}/sources/{sourceId}")
    Map<String, Object> updateProductSource(
            @RequestHeader(HttpHeaders.AUTHORIZATION) @NotBlank String authorization,
            @PathVariable @NotBlank @Size(max = 128) String localProductId,
            @PathVariable @Positive Long sourceId,
            @Valid @RequestBody ProductSourceRequest request) {
        return client.patch(
                authorization,
                "/api/aliexpress/product-sourcing/%s/sources/%d".formatted(localProductId, sourceId),
                request.toUpstreamPayload(),
                MAP_RESPONSE
        );
    }

    @DeleteMapping("/product-sourcing/{localProductId}/sources/{sourceId}")
    Map<String, Object> deleteProductSource(
            @RequestHeader(HttpHeaders.AUTHORIZATION) @NotBlank String authorization,
            @PathVariable @NotBlank @Size(max = 128) String localProductId,
            @PathVariable @Positive Long sourceId) {
        return client.delete(
                authorization,
                "/api/aliexpress/product-sourcing/%s/sources/%d".formatted(localProductId, sourceId),
                MAP_RESPONSE
        );
    }

    @PostMapping("/product-sourcing/{localProductId}/sources/reorder")
    Map<String, Object> reorderProductSources(
            @RequestHeader(HttpHeaders.AUTHORIZATION) @NotBlank String authorization,
            @PathVariable @NotBlank @Size(max = 128) String localProductId,
            @Valid @RequestBody ReorderSourcesRequest request) {
        return client.post(
                authorization,
                "/api/aliexpress/product-sourcing/%s/sources/reorder".formatted(localProductId),
                request.toUpstreamPayload(),
                MAP_RESPONSE
        );
    }

    @GetMapping("/product-sourcing/{localProductId}/sources/{sourceId}/shipping-options")
    Map<String, Object> cachedShippingOptions(
            @RequestHeader(HttpHeaders.AUTHORIZATION) @NotBlank String authorization,
            @PathVariable @NotBlank @Size(max = 128) String localProductId,
            @PathVariable @Positive Long sourceId,
            @RequestParam @NotBlank @Pattern(regexp = "^[A-Z]{2}$", message = "must be an ISO-3166 alpha-2 code") String countryIsoCode,
            @RequestParam(defaultValue = "1") @Min(1) @Max(100) int quantity) {
        return client.get(
                authorization,
                "/api/aliexpress/product-sourcing/%s/sources/%d/shipping-options?countryIsoCode=%s&quantity=%d"
                        .formatted(localProductId, sourceId, countryIsoCode.trim(), quantity),
                MAP_RESPONSE
        );
    }

    @PostMapping("/product-sourcing/{localProductId}/sources/{sourceId}/shipping-options")
    Map<String, Object> refreshShippingOptions(
            @RequestHeader(HttpHeaders.AUTHORIZATION) @NotBlank String authorization,
            @PathVariable @NotBlank @Size(max = 128) String localProductId,
            @PathVariable @Positive Long sourceId,
            @Valid @RequestBody ShippingOptionsRequest request) {
        return client.post(
                authorization,
                "/api/aliexpress/product-sourcing/%s/sources/%d/shipping-options".formatted(localProductId, sourceId),
                request.toUpstreamPayload(),
                MAP_RESPONSE
        );
    }

    @PostMapping("/orders")
    Map<String, Object> placeOrder(
            @RequestHeader(HttpHeaders.AUTHORIZATION) @NotBlank String authorization,
            @RequestHeader(name = "Idempotency-Key", required = false) @Size(max = 128) String idempotencyKey,
            @Valid @RequestBody PlaceOrderRequest request) {
        return orderReadModelService.placeOrder(authorization, idempotencyKey, request);
    }

    @GetMapping("/products/{localProductId}/orders")
    AliExpressProductOrdersResponse productOrders(
            @RequestHeader(HttpHeaders.AUTHORIZATION) @NotBlank String authorization,
            @PathVariable @NotBlank @Size(max = 128) String localProductId,
            @RequestParam(required = false) @Size(max = 128) String status,
            @RequestParam(required = false) @Min(1) @Max(200) Integer limit,
            @RequestParam(required = false) String cursor) {
        return orderReadModelService.ordersForProduct(authorization, localProductId, status, limit, cursor);
    }

    @GetMapping("/products/{localProductId}/fulfillment-events")
    AliExpressProductFulfillmentEventsResponse productFulfillmentEvents(
            @RequestHeader(HttpHeaders.AUTHORIZATION) @NotBlank String authorization,
            @PathVariable @NotBlank @Size(max = 128) String localProductId,
            @RequestParam(defaultValue = "50") @Min(1) @Max(200) int limit) {
        return fulfillmentEventService.eventsForProduct(localProductId, limit);
    }

    @GetMapping("/orders/{aliExpressOrderId}/status")
    Map<String, Object> orderStatus(
            @RequestHeader(HttpHeaders.AUTHORIZATION) @NotBlank String authorization,
            @PathVariable @NotBlank @Size(max = 128) String aliExpressOrderId) {
        return client.get(
                authorization,
                "/api/aliexpress/orders/%s/status".formatted(aliExpressOrderId),
                MAP_RESPONSE
        );
    }

    @GetMapping("/orders/{aliExpressOrderId}/tracking")
    Map<String, Object> tracking(
            @RequestHeader(HttpHeaders.AUTHORIZATION) @NotBlank String authorization,
            @PathVariable @NotBlank @Size(max = 128) String aliExpressOrderId) {
        return orderReadModelService.tracking(authorization, aliExpressOrderId);
    }

    record ProductMappingRequest(
            @NotBlank @Size(max = 128) String localProductId,
            @NotBlank @Size(max = 2000) String aliExpressProductId,
            @NotBlank @Pattern(regexp = "\\d+", message = "must contain only digits") String aliExpressSkuId
    ) {

        Map<String, Object> toUpstreamPayload() {
            return Map.of(
                    "localProductId", localProductId.trim(),
                    "aliExpressProductId", aliExpressProductId.trim(),
                    "aliExpressSkuId", aliExpressSkuId.trim()
            );
        }
    }

    record ProductMappingPatchRequest(
            @Min(1) @Max(20) Integer priority,
            Boolean enabled,
            @Size(max = 128) String logisticsServiceName,
            @Size(max = 2000) String aliExpressProductId,
            @Pattern(regexp = "\\d+", message = "must contain only digits") String aliExpressSkuId
    ) {
    }

    record ProductLookupResponse(
            String aliExpressProductId,
            String defaultSkuId,
            List<Map<String, Object>> variants
    ) {
    }

    record PlaceOrderRequest(
            @Size(max = 128) String externalOrderId,
            @Size(max = 128) String idempotencyKey,
            @NotNull
            @Valid CustomerShippingAddressRequest shippingAddress,
            @NotEmpty @Size(max = 50) List<@NotNull @Valid OrderLineRequest> lines,
            @Size(max = 128)
            String logisticsServiceName
    ) {

        Map<String, Object> toUpstreamPayload() {
            Map<String, Object> payload = new LinkedHashMap<>();
            putIfPresent(payload, "externalOrderId", externalOrderId);
            payload.put("shippingAddress", shippingAddress.toUpstreamPayload());
            payload.put("lines", lines.stream().map(OrderLineRequest::toUpstreamPayload).toList());
            if (logisticsServiceName != null && !logisticsServiceName.isBlank()) {
                payload.put("logisticsServiceName", logisticsServiceName.trim());
            }
            return payload;
        }
    }

    record ProductSourcingStrategyRequest(
            @NotEmpty @Size(max = 20) List<@NotNull @Valid ProductSourceRequest> sources
    ) {

        Map<String, Object> toUpstreamPayload() {
            return Map.of("sources", sources.stream().map(ProductSourceRequest::toUpstreamPayload).toList());
        }
    }

    record ProductSourceRequest(
            Long sourceId,
            @NotBlank @Pattern(regexp = "PRIMARY|BACKUP", message = "must be PRIMARY or BACKUP") String type,
            @Positive int priority,
            @NotBlank @Pattern(regexp = "\\d+", message = "must contain only digits") String aliExpressProductId,
            @NotBlank @Pattern(regexp = "\\d+", message = "must contain only digits") String aliExpressSkuId,
            @Size(max = 128) String logisticsServiceName,
            Boolean enabled,
            @Size(max = 2000) String notes
    ) {

        Map<String, Object> toUpstreamPayload() {
            Map<String, Object> payload = new LinkedHashMap<>();
            if (sourceId != null) {
                payload.put("sourceId", sourceId);
            }
            payload.put("type", type.trim());
            payload.put("priority", priority);
            payload.put("aliExpressProductId", aliExpressProductId.trim());
            payload.put("aliExpressSkuId", aliExpressSkuId.trim());
            putIfPresent(payload, "logisticsServiceName", logisticsServiceName);
            if (enabled != null) {
                payload.put("enabled", enabled);
            }
            putIfPresent(payload, "notes", notes);
            return payload;
        }
    }

    record ReorderSourcesRequest(@NotEmpty @Size(max = 20) List<@NotNull @Valid ReorderSourceRequest> sources) {

        Map<String, Object> toUpstreamPayload() {
            return Map.of("sources", sources.stream().map(ReorderSourceRequest::toUpstreamPayload).toList());
        }
    }

    record ReorderSourceRequest(@NotNull @Positive Long sourceId, @Positive int priority) {

        Map<String, Object> toUpstreamPayload() {
            return Map.of(
                    "sourceId", sourceId,
                    "priority", priority
            );
        }
    }

    record ShippingOptionsRequest(
            @NotBlank @Pattern(regexp = "^[A-Z]{2}$", message = "must be an ISO-3166 alpha-2 code") String countryIsoCode,
            @Min(1) @Max(100) int quantity
    ) {

        Map<String, Object> toUpstreamPayload() {
            return Map.of(
                    "countryIsoCode", countryIsoCode.trim(),
                    "quantity", quantity
            );
        }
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

        Map<String, Object> toUpstreamPayload() {
            Map<String, Object> payload = new LinkedHashMap<>();
            payload.put("fullName", fullName.trim());
            payload.put("phoneNumber", phoneNumber.trim());
            putIfPresent(payload, "email", email);
            payload.put("countryIsoCode", countryIsoCode.trim());
            putIfPresent(payload, "province", province);
            payload.put("city", city.trim());
            payload.put("addressLine1", addressLine1.trim());
            putIfPresent(payload, "addressLine2", addressLine2);
            payload.put("zipCode", zipCode.trim());
            return payload;
        }

        private static void putIfPresent(Map<String, Object> payload, String key, String value) {
            if (value != null && !value.isBlank()) {
                payload.put(key, value.trim());
            }
        }

        @AssertTrue(message = "zipCode must be valid for countryIsoCode")
        boolean isZipCodeValidForCountry() {
            if (countryIsoCode == null || zipCode == null) {
                return true;
            }
            if ("PL".equals(countryIsoCode)) {
                return zipCode.matches("\\d{2}-\\d{3}");
            }
            return true;
        }
    }

    record OrderLineRequest(
            @NotBlank @Size(max = 128) String localProductId,
            @Positive int quantity,
            @Pattern(regexp = "PRIMARY_ONLY|ALLOW_BACKUP|FORCE_SOURCE", message = "must be PRIMARY_ONLY, ALLOW_BACKUP or FORCE_SOURCE")
            String sourcePreference,
            @Positive Long sourceId
    ) {

        OrderLineRequest(String localProductId, int quantity) {
            this(localProductId, quantity, null, null);
        }

        Map<String, Object> toUpstreamPayload() {
            Map<String, Object> payload = new LinkedHashMap<>();
            payload.put("localProductId", localProductId.trim());
            payload.put("quantity", quantity);
            putIfPresent(payload, "sourcePreference", sourcePreference);
            if (sourceId != null) {
                payload.put("sourceId", sourceId);
            }
            return payload;
        }
    }

    private static void putIfPresent(Map<String, Object> payload, String key, String value) {
        if (value != null && !value.isBlank()) {
            payload.put(key, value.trim());
        }
    }
}
