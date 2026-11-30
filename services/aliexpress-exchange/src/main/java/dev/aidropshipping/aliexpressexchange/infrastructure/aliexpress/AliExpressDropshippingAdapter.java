package dev.aidropshipping.aliexpressexchange.infrastructure.aliexpress;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.math.BigDecimal;
import java.text.Normalizer;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Component;
import dev.aidropshipping.aliexpressexchange.domain.model.AliExpressAddressNode;
import dev.aidropshipping.aliexpressexchange.domain.model.AliExpressDeliveryOption;
import dev.aidropshipping.aliexpressexchange.domain.model.AliExpressOrderRequest;
import dev.aidropshipping.aliexpressexchange.domain.model.AliExpressOrderStatus;
import dev.aidropshipping.aliexpressexchange.domain.model.AliExpressProductId;
import dev.aidropshipping.aliexpressexchange.domain.model.AliExpressShippingOption;
import dev.aidropshipping.aliexpressexchange.domain.model.AliExpressSkuId;
import dev.aidropshipping.aliexpressexchange.domain.model.AliExpressSkuVariant;
import dev.aidropshipping.aliexpressexchange.domain.model.AliExpressSourceRejectedException;
import dev.aidropshipping.aliexpressexchange.domain.model.AliExpressStoreRating;
import dev.aidropshipping.aliexpressexchange.domain.model.CustomerShippingAddress;
import dev.aidropshipping.aliexpressexchange.domain.model.PlacedAliExpressOrder;
import dev.aidropshipping.aliexpressexchange.domain.model.ShipmentTracking;
import dev.aidropshipping.aliexpressexchange.domain.port.AliExpressDropshippingPort;
import dev.aidropshipping.aliexpressexchange.domain.service.AliExpressProductSourceValidationException;

@Component
@Profile("!sandbox")
@Slf4j
class AliExpressDropshippingAdapter implements AliExpressDropshippingPort {

    private static final String DEFAULT_SHIP_TO_COUNTRY = "PL";
    private static final ObjectMapper ADDRESS_TREE_MAPPER = new ObjectMapper();
    private static final Pattern NAME_WITH_PART = Pattern.compile("^(.*?)\\s*\\((.+)\\)\\s*$");
    private static final AliExpressOrderCreateProperties DEFAULT_ORDER_CREATE_PROPERTIES =
            new AliExpressOrderCreateProperties(false, "USD");

    private final AliExpressGateway gateway;
    private final AliExpressOrderCreateProperties orderCreateProperties;

    @Autowired
    AliExpressDropshippingAdapter(
            AliExpressGateway gateway,
            AliExpressOrderCreateProperties orderCreateProperties
    ) {
        this.gateway = gateway;
        this.orderCreateProperties = orderCreateProperties;
    }

    AliExpressDropshippingAdapter(AliExpressGateway gateway) {
        this(gateway, DEFAULT_ORDER_CREATE_PROPERTIES);
    }

    @Override
    public PlacedAliExpressOrder placeOrder(AliExpressOrderRequest orderRequest) {
        log.info(
                "Placing AliExpress order externalOrderId={} itemCount={} tryToPayEnabled={}",
                orderRequest.externalOrderId(),
                orderRequest.items().size(),
                orderCreateProperties.tryToPayEnabled()
        );
        final JsonNode response;
        try {
            List<Map<String, Object>> productItems = orderRequest.items().stream()
                    .map(item -> {
                        String skuAttr = resolveSkuAttr(item.productId(), item.skuId());
                        log.info(
                                "Prepared AliExpress order item productId={} skuId={} skuAttr={} quantity={} logisticsServiceName={}",
                                item.productId().value(),
                                item.skuId().value(),
                                skuAttr,
                                item.quantity(),
                                item.logisticsServiceName()
                        );
                        return toProductItemPayload(
                                item.productId().value(),
                                skuAttr,
                                item.quantity(),
                                item.logisticsServiceName()
                        );
                    })
                    .toList();
            response = placeOrder(orderRequest, productItems);
            throwIfBusinessFailure(response, "AliExpress place order rejected request");
        } catch (AliExpressApiException exception) {
            if (AliExpressSourceRejectedException.matches(exception.getMessage())) {
                throw new AliExpressSourceRejectedException(exception.getMessage(), exception);
            }
            throw exception;
        }
        String orderId = findFirstText(
                response,
                "order_list",
                "order_id_list",
                "order_ids",
                "orderIds",
                "order_id",
                "orderId",
                "order_no",
                "orderNumber",
                "number"
        );
        if (orderId == null) {
            log.warn(
                    "AliExpress place order response did not contain order id requestId={} error={}",
                    requestId(response),
                    describeBusinessError(response)
            );
            throw new AliExpressApiException("AliExpress place order response does not contain an order id%s"
                    .formatted(describeBusinessError(response)));
        }

        log.info(
                "AliExpress order placed externalOrderId={} aliExpressOrderId={} requestId={}",
                orderRequest.externalOrderId(),
                orderId,
                requestId(response)
        );
        warnIfAutoPayFailed(orderRequest, orderId, response);
        return new PlacedAliExpressOrder(orderId, response.toString());
    }

    private JsonNode placeOrder(AliExpressOrderRequest orderRequest, List<Map<String, Object>> productItems) {
        Map<String, Object> placeOrderPayload = Map.of(
                "out_order_id", orderRequest.externalOrderId(),
                "logistics_address", toAddressPayload(orderRequest.shippingAddress()),
                "product_items", productItems
        );
        String method = orderCreateMethod();
        Map<String, Object> diagnosticSummary = orderCreateDiagnosticSummary(
                method,
                orderRequest,
                placeOrderPayload,
                productItems
        );
        log.info(
                "Submitting AliExpress order create request externalOrderId={} method={} tryToPayEnabled={} diagnosticSummary={}",
                orderRequest.externalOrderId(),
                method,
                orderCreateProperties.tryToPayEnabled(),
                diagnosticSummary
        );
        try {
            if (!orderCreateProperties.tryToPayEnabled()) {
                return gateway.execute(method, Map.of(
                        "param_place_order_request4_open_api_d_t_o", placeOrderPayload
                ));
            }
            log.info(
                    "Using AliExpress DS order create try_to_pay flow externalOrderId={} payCurrency={}",
                    orderRequest.externalOrderId(),
                    orderCreateProperties.payCurrency()
            );
            return gateway.execute(method, Map.of(
                    "ds_extend_request", Map.of(
                            "payment", Map.of(
                                    "pay_currency", orderCreateProperties.payCurrency(),
                                    "try_to_pay", "true"
                            )
                    ),
                    "param_place_order_request4_open_api_d_t_o", placeOrderPayload
            ));
        } catch (AliExpressApiException exception) {
            log.warn(
                    "AliExpress order create request failed externalOrderId={} method={} tryToPayEnabled={} diagnosticSummary={} error={}",
                    orderRequest.externalOrderId(),
                    method,
                    orderCreateProperties.tryToPayEnabled(),
                    diagnosticSummary,
                    exception.getMessage()
            );
            throw exception;
        }
    }

    /**
     * Zamówienie złożone, ale niezapłacone.
     *
     * <p>Gdy `try_to_pay` się nie uda, AliExpress NIE zwraca błędu: odpowiedź
     * ma {@code is_success: true} i numer zamówienia, a powód porażki płatności
     * leży obok, w {@code error_msg} — na przykład
     * {@code "OrderCreated, autoPay fail:noBenefit"}. Zamówienie faktycznie
     * powstało, więc nie jest to sytuacja do rzucenia wyjątkiem; ale zostaje
     * w stanie WAIT_BUYER_PAY i paczka nie ruszy, dopóki ktoś nie zapłaci
     * ręcznie.
     *
     * <p>Bez tego ostrzeżenia jedynym śladem po nieudanej płatności był status
     * u dostawcy odpytywany kilkanaście sekund później — a po drodze wszystko
     * wyglądało na udane.
     */
    private void warnIfAutoPayFailed(AliExpressOrderRequest orderRequest, String orderId, JsonNode response) {
        if (!orderCreateProperties.tryToPayEnabled()) {
            return;
        }
        String message = findFirstText(response, "error_msg", "errorMsg");
        if (message == null || !message.toLowerCase(Locale.ROOT).contains("autopay")) {
            return;
        }
        log.warn(
                "AliExpress created the order but did not pay for it externalOrderId={} aliExpressOrderId={} "
                        + "reason={} code={} requestId={}",
                orderRequest.externalOrderId(),
                orderId,
                message,
                findFirstText(response, "error_code", "errorCode"),
                requestId(response)
        );
    }

    private String orderCreateMethod() {
        if (!orderCreateProperties.tryToPayEnabled()) {
            return AliExpressDropshippingMethods.PLACE_ORDER;
        }
        return AliExpressDropshippingMethods.DS_ORDER_CREATE;
    }

    private Map<String, Object> orderCreateDiagnosticSummary(
            String method,
            AliExpressOrderRequest orderRequest,
            Map<String, Object> placeOrderPayload,
            List<Map<String, Object>> productItems
    ) {
        @SuppressWarnings("unchecked")
        Map<String, Object> addressPayload = (Map<String, Object>) placeOrderPayload.get("logistics_address");
        Map<String, Object> summary = new LinkedHashMap<>();
        summary.put("method", method);
        summary.put("externalOrderId", orderRequest.externalOrderId());
        summary.put("tryToPayEnabled", orderCreateProperties.tryToPayEnabled());
        if (orderCreateProperties.tryToPayEnabled()) {
            summary.put("payCurrency", orderCreateProperties.payCurrency());
        }
        summary.put("shipToCountry", addressPayload.get("country"));
        summary.put("phoneCountry", addressPayload.get("phone_country"));
        summary.put("provincePresent", hasText(addressPayload.get("province")));
        summary.put("cityPresent", hasText(addressPayload.get("city")));
        summary.put("zipPresent", hasText(addressPayload.get("zip")));
        summary.put("locationTreeAddressResolved", addressPayload.containsKey("location_tree_address_id"));
        summary.put(
                "items",
                productItems.stream()
                        .map(this::orderItemDiagnosticSummary)
                        .toList()
        );
        return summary;
    }

    private Map<String, Object> orderItemDiagnosticSummary(Map<String, Object> productItem) {
        Map<String, Object> summary = new LinkedHashMap<>();
        summary.put("productId", productItem.get("product_id"));
        summary.put("skuAttr", productItem.get("sku_attr"));
        summary.put("quantity", productItem.get("product_count"));
        summary.put("logisticsServiceName", productItem.get("logistics_service_name"));
        return summary;
    }

    private boolean hasText(Object value) {
        return value != null && !value.toString().isBlank();
    }

    @Override
    public AliExpressOrderStatus getOrderStatus(String aliExpressOrderId) {
        log.debug("Fetching AliExpress order status aliExpressOrderId={}", aliExpressOrderId);
        JsonNode response = orderDetails(aliExpressOrderId);
        String status = resolvedOrderStatus(response);
        if (status == null) {
            log.warn(
                    "AliExpress order status missing aliExpressOrderId={} requestId={}",
                    aliExpressOrderId,
                    requestId(response)
            );
            throw new AliExpressApiException("AliExpress order response does not contain a status");
        }

        log.info(
                "Fetched AliExpress order status aliExpressOrderId={} status={} requestId={}",
                aliExpressOrderId,
                status,
                requestId(response)
        );
        return new AliExpressOrderStatus(aliExpressOrderId, status, response.toString());
    }

    private String resolvedOrderStatus(JsonNode response) {
        String endReason = findFirstText(response, "end_reason", "endReason");
        if ("CANCELED".equalsIgnoreCase(endReason) || "CANCELLED".equalsIgnoreCase(endReason)) {
            return "CANCELLED";
        }

        String orderStatus = findFirstText(response, "order_status", "orderStatus", "status");
        if ("PLACE_ORDER_SUCCESS".equals(orderStatus) && hasText(findFirstText(response, "pay_timeout_second", "payTimeoutSecond"))) {
            return "WAIT_BUYER_PAY";
        }
        return orderStatus;
    }

    @Override
    public ShipmentTracking getTracking(String aliExpressOrderId) {
        return getTracking(aliExpressOrderId, null);
    }

    @Override
    public ShipmentTracking getTracking(String aliExpressOrderId, String countryIsoCode) {
        String persistedCountry = trackingCountry(countryIsoCode);
        log.debug("Fetching AliExpress tracking aliExpressOrderId={}", aliExpressOrderId);
        JsonNode orderDetails = orderDetails(aliExpressOrderId);
        String trackingNumber = findFirstText(orderDetails, "tracking_number", "trackingNumber", "logistics_no", "waybill_no");
        if (trackingNumber == null) {
            log.warn(
                    "AliExpress tracking number missing aliExpressOrderId={} orderDetailsRequestId={}",
                    aliExpressOrderId,
                    requestId(orderDetails)
            );
            throw new AliExpressApiException("AliExpress order response does not contain a tracking number");
        }

        JsonNode response = gateway.execute(
                AliExpressDropshippingMethods.TRACKING_INFO,
                trackingInfoPayload(aliExpressOrderId, trackingNumber, orderDetails, persistedCountry)
        );
        throwIfBusinessFailure(response, "AliExpress tracking request rejected");
        String status = trackingStatusDescription(response);
        log.info(
                "Fetched AliExpress tracking aliExpressOrderId={} trackingNumber={} status={} requestId={}",
                aliExpressOrderId,
                trackingNumber,
                status,
                requestId(response)
        );
        return new ShipmentTracking(aliExpressOrderId, trackingNumber, status, response.toString());
    }

    @Override
    public void validateProductSource(AliExpressProductId productId, AliExpressSkuId skuId) {
        log.debug("Validating AliExpress source productId={} skuId={}", productId.value(), skuId.value());
        JsonNode response = gateway.execute(AliExpressDropshippingMethods.PRODUCT_DETAILS, Map.of(
                "product_id", productId.value(),
                "ship_to_country", DEFAULT_SHIP_TO_COUNTRY
        ));
        if (!containsText(response, productId.value(), "product_id", "productId", "item_id", "itemId")) {
            log.warn(
                    "AliExpress source validation failed for productId={} skuId={} field=aliExpressProductId requestId={}",
                    productId.value(),
                    skuId.value(),
                    requestId(response)
            );
            throw new AliExpressProductSourceValidationException(
                    "aliExpressProductId",
                    "AliExpress product id does not exist"
            );
        }
        if (!containsText(response, skuId.value(), "sku_id", "skuId", "sku_attr", "skuAttr", "id")) {
            log.warn(
                    "AliExpress source validation failed for productId={} skuId={} field=aliExpressSkuId requestId={}",
                    productId.value(),
                    skuId.value(),
                    requestId(response)
            );
            throw new AliExpressProductSourceValidationException(
                    "aliExpressSkuId",
                    "AliExpress SKU id does not exist for product"
            );
        }
        log.info(
                "AliExpress source validated productId={} skuId={} requestId={}",
                productId.value(),
                skuId.value(),
                requestId(response)
        );
    }

    @Override
    public List<AliExpressSkuVariant> getProductVariants(AliExpressProductId productId) {
        return getProductVariants(productId, DEFAULT_SHIP_TO_COUNTRY);
    }

    @Override
    public List<AliExpressSkuVariant> getProductVariants(AliExpressProductId productId, String shipToCountryIsoCode) {
        log.info("Fetching AliExpress product variants productId={} shipTo={}", productId.value(), shipToCountryIsoCode);
        JsonNode response = gateway.execute(AliExpressDropshippingMethods.PRODUCT_DETAILS, Map.of(
                "product_id", productId.value(),
                "ship_to_country", shipToCountryIsoCode
        ));
        throwIfBusinessFailure(response, "AliExpress product variants request rejected");
        List<AliExpressSkuVariant> variants = productVariants(response);
        log.info(
                "Parsed AliExpress product variants productId={} requestId={} variantCount={}",
                productId.value(),
                requestId(response),
                variants.size()
        );
        return variants;
    }

    @Override
    public dev.aidropshipping.aliexpressexchange.domain.model.AliExpressProductDetails getProductDetails(AliExpressProductId productId) {
        JsonNode response = gateway.execute(AliExpressDropshippingMethods.PRODUCT_DETAILS, Map.of(
                "product_id", productId.value(), "ship_to_country", DEFAULT_SHIP_TO_COUNTRY,
                "target_currency", "USD", "target_language", "EN"));
        throwIfBusinessFailure(response, "AliExpress product details request rejected");
        JsonNode base = response.findValue("ae_item_base_info_dto");
        if (base == null) base = response.findValue("aeItemBaseInfoDto");
        List<Map<String,String>> properties = new ArrayList<>();
        JsonNode attrs = response.findValue("ae_item_properties");
        if (attrs == null) attrs = response.findValue("aeItemProperties");
        if (attrs != null && !attrs.isArray()) attrs = attrs.findValue("ae_item_property");
        if (attrs != null && attrs.isArray()) for (JsonNode attr : attrs) {
            String name = firstDirectText(attr, "attr_name", "attrName");
            String value = firstDirectText(attr, "attr_value", "attrValue");
            if (name != null && value != null) properties.add(Map.of("name",name,"value",value));
        }
        var images = new java.util.LinkedHashSet<String>();
        var videos = new java.util.LinkedHashSet<String>();
        collectMediaUrls(response, images, "image_urls", "imageUrls");
        collectMediaUrls(response, videos, "media_url", "video_url", "videoUrl");
        List<AliExpressSkuVariant> variants = productVariants(response);
        for (var variant : variants) if (variant.imageUrl() != null) images.add(variant.imageUrl());
        // Popularity and reviews as AliExpress reports them, so buyers can prefer proven offers.
        JsonNode store = response.findValue("ae_store_info");
        if (store == null) store = response.findValue("aeStoreInfo");
        return new dev.aidropshipping.aliexpressexchange.domain.model.AliExpressProductDetails(
                productId.value(), base == null ? null : firstDirectText(base,"subject","title"),
                base == null ? null : firstDirectText(base,"detail","description"),
                List.copyOf(properties), List.copyOf(images), List.copyOf(videos), variants,
                decimalDirect(base, "avg_evaluation_rating", "avgEvaluationRating"),
                countDirect(base, "evaluation_count", "evaluationCount"),
                countDirect(base, "sales_count", "salesCount"),
                store == null || !store.isObject() ? null : new AliExpressStoreRating(
                        firstDirectText(store, "store_id", "storeId"),
                        firstDirectText(store, "store_name", "storeName"),
                        decimalDirect(store, "item_as_described_rating", "itemAsDescribedRating"),
                        decimalDirect(store, "communication_rating", "communicationRating"),
                        decimalDirect(store, "shipping_speed_rating", "shippingSpeedRating")));
    }

    /** Counts such as "1,234" or "5000+" from AliExpress; anything without digits stays null. */
    private Integer countDirect(JsonNode node, String... fieldNames) {
        String value = firstDirectText(node, fieldNames);
        if (value == null) {
            return null;
        }
        String digits = value.replaceAll("[^0-9]", "");
        if (digits.isEmpty() || digits.length() > 9) {
            return null;
        }
        return Integer.valueOf(digits);
    }

    private void collectMediaUrls(JsonNode node, java.util.Set<String> urls, String... names) {
        if (node == null) return;
        if (node.isObject()) node.fields().forEachRemaining(entry -> {
            if (java.util.Arrays.asList(names).contains(entry.getKey())) {
                JsonNode value = entry.getValue();
                if (value.isTextual()) for (String url : value.asText().split(";")) {
                    if (url.startsWith("https://")) urls.add(url.trim());
                }
                if (value.isArray()) for (JsonNode item : value) {
                    if (item.isTextual() && item.asText().startsWith("https://")) urls.add(item.asText());
                }
            } else collectMediaUrls(entry.getValue(), urls, names);
        });
        else if (node.isArray()) for (JsonNode item : node) collectMediaUrls(item, urls, names);
    }

    @Override
    public List<AliExpressShippingOption> getShippingOptions(
            AliExpressProductId productId,
            AliExpressSkuId skuId,
            int quantity,
            String countryIsoCode
    ) {
        return getShippingOptions(productId,skuId,quantity,countryIsoCode,"CN");
    }

    @Override
    public List<AliExpressShippingOption> getShippingOptions(AliExpressProductId productId,
            AliExpressSkuId skuId, int quantity, String countryIsoCode, String shipFromCountryIsoCode) {
        log.info(
                "Requesting AliExpress shipping options productId={} skuId={} countryIsoCode={} quantity={} shipFrom={}",
                productId.value(),
                skuId.value(),
                countryIsoCode,
                quantity, shipFromCountryIsoCode
        );
        /* sku_id jest wymagany. Bez niego AliExpress odpowiada
           {"result":{"error_desc":"skuId is need","success":false}} — czyli
           poprawnym HTTP 200 z odmową w środku. Koszt wysyłki liczy się z wagi
           i gabarytu konkretnego wariantu, więc sam identyfikator listingu
           dostawcy nie wystarcza. */
        JsonNode response = gateway.execute(AliExpressDropshippingMethods.SHIPPING_OPTIONS, Map.of(
                "param_aeop_freight_calculate_for_buyer_d_t_o", Map.of(
                        "country_code", countryIsoCode,
                        "product_id", productId.value(),
                        "sku_id", skuId.value(),
                        "product_num", quantity,
                        "send_goods_country_code", shipFromCountryIsoCode
                )
        ));
        throwIfBusinessFailure(response, "AliExpress shipping options request rejected");
        List<AliExpressShippingOption> options = shippingOptions(response);
        if (options.isEmpty()) {
            log.warn(
                    "AliExpress shipping options parsed empty productId={} skuId={} countryIsoCode={} quantity={} requestId={} error={}",
                    productId.value(),
                    skuId.value(),
                    countryIsoCode,
                    quantity,
                    requestId(response),
                    describeBusinessError(response)
            );
            throw new AliExpressApiException("AliExpress shipping options response does not contain service_name%s"
                    .formatted(describeBusinessError(response)));
        }
        log.info(
                "Parsed AliExpress shipping options productId={} skuId={} countryIsoCode={} quantity={} requestId={} optionCount={} services={}",
                productId.value(),
                skuId.value(),
                countryIsoCode,
                quantity,
                requestId(response),
                options.size(),
                options.stream().map(AliExpressShippingOption::serviceName).toList()
        );
        return options;
    }

    @Override
    public List<AliExpressDeliveryOption> getDeliveryOptions(AliExpressProductId productId,
            AliExpressSkuId skuId, int quantity, String countryIsoCode) {
        log.info(
                "Requesting AliExpress delivery options productId={} skuId={} countryIsoCode={} quantity={}",
                productId.value(), skuId.value(), countryIsoCode, quantity
        );
        /* queryDeliveryReq i nazwy pól według odpowiedzi API (lampka Choice: freight.calculate „90”,
           freight.query 15–20 dni; rękawica: freight.calculate bez opcji Choice, freight.query CAINIAO_FULFILLMENT_STD 8–11 dni). */
        JsonNode response = gateway.execute(AliExpressDropshippingMethods.DELIVERY_OPTIONS, Map.of(
                "queryDeliveryReq", Map.of(
                        "productId", productId.value(),
                        "selectedSkuId", skuId.value(),
                        "quantity", quantity,
                        "shipToCountry", countryIsoCode,
                        "currency", "USD",
                        "language", "en_US",
                        "locale", "en_US"
                )
        ));
        log.debug("AliExpress delivery options raw productId={} skuId={} response={}",
                productId.value(), skuId.value(), response);
        throwIfBusinessFailure(response, "AliExpress delivery options request rejected");
        List<AliExpressDeliveryOption> options = deliveryOptions(response);
        if (options.isEmpty()) {
            throw new AliExpressApiException("AliExpress delivery options response does not contain delivery options%s"
                    .formatted(describeBusinessError(response)));
        }
        log.info(
                "Parsed AliExpress delivery options productId={} skuId={} countryIsoCode={} optionCount={} codes={}",
                productId.value(), skuId.value(), countryIsoCode, options.size(),
                options.stream().map(AliExpressDeliveryOption::code).toList()
        );
        return options;
    }

    @Override
    public List<AliExpressAddressNode> getAddressProvinces(String countryIsoCode) {
        log.info("Fetching AliExpress address provinces countryIsoCode={}", countryIsoCode);
        List<AliExpressAddressNode> nodes = addressTreeProvinces(countryIsoCode);
        log.info("Fetched AliExpress address provinces countryIsoCode={} count={}", countryIsoCode, nodes.size());
        return nodes;
    }

    @Override
    public List<AliExpressAddressNode> getAddressCities(String countryIsoCode, String provinceId) {
        log.info("Fetching AliExpress address cities countryIsoCode={} provinceId={}", countryIsoCode, provinceId);
        List<AliExpressAddressNode> nodes = addressTreeCities(countryIsoCode, provinceId);
        log.info(
                "Fetched AliExpress address cities countryIsoCode={} provinceId={} count={}",
                countryIsoCode,
                provinceId,
                nodes.size()
        );
        return nodes;
    }

    private List<AliExpressSkuVariant> productVariants(JsonNode response) {
        Map<String, AliExpressSkuVariant> variants = new LinkedHashMap<>();
        addSkuPathVariants(variants, response.findValue("skuPaths"), response.findValue("skuImagesMap"));
        addSkuInfoVariants(variants, response.findValue("ae_item_sku_info_dtos"));
        addSkuInfoVariants(variants, response.findValue("aeItemSkuInfoDtos"));
        addAeopSkuVariants(variants, response.findValue("aeop_ae_product_s_k_us"));
        addAeopSkuVariants(variants, response.findValue("aeopAeProductSKUs"));
        return List.copyOf(variants.values());
    }

    private void addSkuPathVariants(
            Map<String, AliExpressSkuVariant> variants,
            JsonNode skuPaths,
            JsonNode skuImagesMap
    ) {
        if (skuPaths == null || !skuPaths.isArray()) {
            return;
        }
        for (JsonNode item : skuPaths) {
            String skuId = firstDirectText(item, "skuIdStr", "sku_id", "skuId", "id");
            if (skuId == null) {
                continue;
            }
            String rawSkuAttr = firstDirectText(item, "skuAttr", "sku_attr", "path");
            String skuAttr = normalizeSkuAttr(rawSkuAttr);
            putVariant(variants, new AliExpressSkuVariant(
                    skuId,
                    skuAttr,
                    labelFromSkuAttr(rawSkuAttr),
                    firstInteger(item, "skuStock", "sku_stock", "skuAvailableStock", "sku_available_stock"),
                    firstBoolean(item, "salable", "saleable", "available"),
                    imageForSkuId(skuImagesMap, skuId),
                    offerSalePrice(item),
                    firstDirectText(item, "currency_code", "currencyCode")
            ));
        }
    }

    private void addSkuInfoVariants(Map<String, AliExpressSkuVariant> variants, JsonNode skuInfos) {
        if (skuInfos == null || !skuInfos.isArray()) {
            return;
        }
        for (JsonNode item : skuInfos) {
            JsonNode properties = item.findValue("ae_sku_property_dtos");
            if (properties == null) {
                properties = item.findValue("aeSkuPropertyDtos");
            }
            String skuId = firstDirectText(item, "sku_id", "skuId", "id");
            if (skuId == null) {
                continue;
            }
            String rawSkuAttr = firstDirectText(item, "sku_attr", "skuAttr", "id");
            String skuAttr = normalizeSkuAttr(rawSkuAttr);
            putVariant(variants, new AliExpressSkuVariant(
                    skuId,
                    skuAttr,
                    labelFromProperties(properties, labelFromSkuAttr(rawSkuAttr)),
                    firstInteger(item, "sku_available_stock", "skuAvailableStock", "s_kuavailable_stock", "ipm_sku_stock"),
                    saleableFromStock(item, firstInteger(item, "sku_available_stock", "skuAvailableStock", "s_kuavailable_stock", "ipm_sku_stock")),
                    imageFromProperties(properties),
                    offerSalePrice(item),
                    firstDirectText(item, "currency_code", "currencyCode")
            ));
        }
    }

    private void addAeopSkuVariants(Map<String, AliExpressSkuVariant> variants, JsonNode skuInfos) {
        if (skuInfos == null || !skuInfos.isArray()) {
            return;
        }
        for (JsonNode item : skuInfos) {
            JsonNode properties = item.findValue("aeop_skuproperty");
            if (properties == null) {
                properties = item.findValue("aeopSkuproperty");
            }
            String skuId = firstDirectText(item, "sku_id", "skuId", "id");
            if (skuId == null) {
                continue;
            }
            String skuAttr = skuAttrFromProperties(properties);
            putVariant(variants, new AliExpressSkuVariant(
                    skuId,
                    skuAttr,
                    labelFromProperties(properties, null),
                    firstInteger(item, "s_kuavailable_stock", "skuAvailableStock", "ipm_sku_stock"),
                    saleableFromStock(item, firstInteger(item, "s_kuavailable_stock", "skuAvailableStock", "ipm_sku_stock")),
                    imageFromProperties(properties),
                    offerSalePrice(item),
                    firstDirectText(item, "currency_code", "currencyCode")
            ));
        }
    }

    /**
     * Cena dropshipperska wariantu.
     *
     * <p>Kolejność pól nie jest przypadkowa: {@code offer_sale_price} to nasza
     * cena po rabacie programu, {@code offer_bulk_sale_price} to jej odpowiednik
     * przy zamówieniu hurtowym, a {@code sku_price} to cena detaliczna z karty
     * produktu — u tego produktu ponad dwa razy wyższa. Sięgamy po nią dopiero
     * wtedy, gdy dostawca nie podał ceny dropshipperskiej, bo lepiej przeszacować
     * własny koszt niż go zaniżyć.
     */
    private BigDecimal offerSalePrice(JsonNode item) {
        BigDecimal offer = decimalDirect(item, "offer_sale_price", "offerSalePrice");
        if (offer != null) {
            return offer;
        }
        BigDecimal bulk = decimalDirect(item, "offer_bulk_sale_price", "offerBulkSalePrice");
        return bulk != null ? bulk : decimalDirect(item, "sku_price", "skuPrice");
    }

    private BigDecimal decimalDirect(JsonNode node, String... fieldNames) {
        String value = firstDirectText(node, fieldNames);
        if (value == null) {
            return null;
        }
        try {
            return new BigDecimal(value.trim());
        } catch (NumberFormatException exception) {
            return null;
        }
    }

    private void putVariant(Map<String, AliExpressSkuVariant> variants, AliExpressSkuVariant variant) {
        if (variant.skuId() == null || variant.skuId().isBlank()) {
            return;
        }
        String key = variant.skuId() + "|" + (variant.skuAttr() == null ? "" : variant.skuAttr());
        variants.putIfAbsent(key, variant);
    }

    private String skuAttrFromProperties(JsonNode properties) {
        if (properties == null || !properties.isArray()) {
            return null;
        }
        List<String> parts = new ArrayList<>();
        for (JsonNode property : properties) {
            String propertyId = firstDirectText(property, "sku_property_id", "skuPropertyId");
            String valueId = firstDirectText(property, "property_value_id", "propertyValueId");
            if (propertyId != null && valueId != null) {
                parts.add(propertyId + ":" + valueId);
            }
        }
        return parts.isEmpty() ? null : String.join(";", parts);
    }

    private String labelFromSkuAttr(String skuAttr) {
        if (skuAttr == null) {
            return null;
        }
        int separator = skuAttr.indexOf('#');
        if (separator < 0 || separator == skuAttr.length() - 1) {
            return null;
        }
        return skuAttr.substring(separator + 1);
    }

    private String labelFromProperties(JsonNode properties, String fallback) {
        if (properties == null || !properties.isArray()) {
            return fallback;
        }
        List<String> labels = new ArrayList<>();
        for (JsonNode property : properties) {
            String label = firstDirectText(
                    property,
                    "property_value_definition_name",
                    "propertyValueDefinitionName",
                    "sku_property_value",
                    "skuPropertyValue",
                    "propertyValueDisplayName"
            );
            if (label != null && !label.isBlank()) {
                labels.add(label);
            }
        }
        return labels.isEmpty() ? fallback : String.join(" / ", labels);
    }

    private String imageForSkuId(JsonNode skuImagesMap, String skuId) {
        if (skuImagesMap == null || skuId == null || !skuImagesMap.isObject()) {
            return null;
        }
        JsonNode image = skuImagesMap.get(skuId);
        if (image == null || image.isNull()) {
            return null;
        }
        if (image.isArray() && !image.isEmpty()) {
            return image.get(0).asText(null);
        }
        return image.asText(null);
    }

    private String imageFromProperties(JsonNode properties) {
        if (properties == null || !properties.isArray()) {
            return null;
        }
        for (JsonNode property : properties) {
            String image = firstDirectText(property, "sku_image", "skuImage", "skuPropertyImagePath");
            if (image != null && !image.isBlank()) {
                return image;
            }
        }
        return null;
    }

    private Boolean saleableFromStock(JsonNode item, Integer stock) {
        Boolean direct = firstBoolean(item, "salable", "saleable", "available", "sku_stock", "skuStock");
        if (direct != null) {
            return direct;
        }
        return stock == null ? null : stock > 0;
    }

    private JsonNode orderDetails(String aliExpressOrderId) {
        return gateway.execute(AliExpressDropshippingMethods.ORDER_DETAILS, Map.of(
                "single_order_query", Map.of("order_id", aliExpressOrderId)
        ));
    }

    private Map<String, Object> trackingInfoPayload(
            String aliExpressOrderId,
            String trackingNumber,
            JsonNode orderDetails,
            String persistedCountry
    ) {
        // Actual order.get responses can contain logistics data without a country.
        // The BFF retains the checkout address; never substitute a default market.
        String country = persistedCountry != null
                ? persistedCountry
                : trackingCountry(findFirstText(orderDetails, "country", "to_area"));
        if (country == null) {
            throw new AliExpressApiException("Tracking destination country is missing from the saved order address and AliExpress response");
        }
        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("logistics_no", trackingNumber);
        payload.put("origin", "ESCROW");
        payload.put("out_ref", aliExpressOrderId);
        putIfPresent(payload, "service_name", findFirstText(orderDetails, "service_name", "logistics_service_name", "logistics_service"));
        payload.put("to_area", country);
        return payload;
    }

    private String trackingStatusDescription(JsonNode response) {
        JsonNode details = response.findValue("details");
        String description = null;
        String latestDate = null;
        if (details != null && details.isArray()) {
            for (JsonNode event : details) {
                String eventDescription = firstDirectText(event, "event_desc");
                if (eventDescription == null) continue;
                // Provider dates use yyyy-MM-dd HH:mm:ss; do not rely on list order.
                String eventDate = firstDirectText(event, "event_date");
                if (description == null || (eventDate != null
                        && (latestDate == null || eventDate.compareTo(latestDate) > 0))) {
                    description = eventDescription;
                    latestDate = eventDate;
                }
            }
        }
        return description != null ? description : findFirstText(
                response,
                "logistics_status",
                "logisticsStatus",
                "tracking_status",
                "order_status",
                "orderStatus",
                "status"
        );
    }

    private String trackingCountry(String value) {
        if (value == null) return null;
        String normalized = value.trim().toUpperCase(Locale.ROOT);
        if (!java.util.Set.of(Locale.getISOCountries()).contains(normalized)) {
            throw new AliExpressApiException("Tracking destination country must be a valid ISO-3166 alpha-2 code");
        }
        return normalized;
    }

    private String resolveSkuAttr(AliExpressProductId productId, AliExpressSkuId skuId) {
        String skuValue = normalizeSkuAttr(skuId.value());
        if (skuValue.contains(":")) {
            return skuValue;
        }

        JsonNode response = gateway.execute(AliExpressDropshippingMethods.PRODUCT_DETAILS, Map.of(
                "product_id", productId.value(),
                "ship_to_country", DEFAULT_SHIP_TO_COUNTRY
        ));
        String skuAttr = findSkuAttrForSkuId(response, skuValue);
        if (skuAttr == null) {
            log.warn(
                    "Could not resolve AliExpress sku_attr productId={} skuId={} requestId={} error={}",
                    productId.value(),
                    skuValue,
                    requestId(response),
                    describeBusinessError(response)
            );
            throw new AliExpressApiException("AliExpress product response does not contain sku_attr for skuId=%s%s"
                    .formatted(skuValue, describeBusinessError(response)));
        }
        log.debug(
                "Resolved AliExpress sku_attr productId={} skuId={} skuAttr={} requestId={}",
                productId.value(),
                skuValue,
                skuAttr,
                requestId(response)
        );
        return skuAttr;
    }

    private String findSkuAttrForSkuId(JsonNode node, String skuId) {
        if (node == null || node.isNull()) {
            return null;
        }
        if (node.isObject() && containsDirectText(node, skuId, "sku_id", "skuId", "skuIdStr", "id")) {
            String skuAttr = findFirstText(node, "sku_attr", "skuAttr", "path");
            if (skuAttr != null) {
                return normalizeSkuAttr(skuAttr);
            }
        }
        if (node.isContainerNode()) {
            for (JsonNode child : node) {
                String skuAttr = findSkuAttrForSkuId(child, skuId);
                if (skuAttr != null) {
                    return skuAttr;
                }
            }
        }
        return null;
    }

    /**
     * Identyfikator wariantu bez etykiet czytanych przez człowieka.
     *
     * <p>AliExpress zapisuje wariant jako listę cech rozdzielonych średnikiem,
     * a w każdej z nich może doklejać po krzyżyku nazwę do pokazania:
     * {@code 14:200661158#Green Suit;200007763:201336100}. Krzyżyk stoi więc
     * w ŚRODKU ciągu, nie na końcu.
     *
     * <p>Wcześniej ucinaliśmy wszystko od pierwszego krzyżyka, przez co
     * z dwucechowego wariantu zostawała pierwsza cecha, a druga znikała.
     * AliExpress odrzucał wtedy zamówienie komunikatem
     * {@code SKU_NOT_EXIST_SUPER_LINK} — bo sama pierwsza cecha nie wskazuje
     * żadnego wariantu. Etykietę zdejmujemy teraz w obrębie każdej cechy
     * z osobna i sklejamy je z powrotem.
     */
    private String normalizeSkuAttr(String value) {
        if (value == null) {
            return null;
        }
        StringBuilder normalized = new StringBuilder();
        for (String property : value.split(";", -1)) {
            int labelSeparator = property.indexOf('#');
            String bare = labelSeparator >= 0 ? property.substring(0, labelSeparator) : property;
            if (bare.isBlank()) {
                continue;
            }
            if (!normalized.isEmpty()) {
                normalized.append(';');
            }
            normalized.append(bare.trim());
        }
        return normalized.isEmpty() ? value : normalized.toString();
    }

    private Map<String, Object> toAddressPayload(CustomerShippingAddress address) {
        String phoneCountry = phoneCountryCode(address.countryIsoCode());
        AddressLocation location = resolveAddressLocation(address);
        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("contact_person", asciiFold(address.fullName()));
        payload.put("full_name", asciiFold(address.fullName()));
        payload.put("mobile_no", mobileNumberWithoutCountryCode(address.phoneNumber(), phoneCountry));
        payload.put("phone_country", phoneCountry);
        payload.put("email", valueOrEmpty(address.email()));
        payload.put("country", address.countryIsoCode());
        payload.put("province", valueOrEmpty(location == null ? asciiFold(address.province()) : location.provinceName()));
        payload.put("city", location == null ? asciiFold(address.city()) : location.cityName());
        payload.put("address", asciiFold(address.addressLine1()));
        payload.put("address2", valueOrEmpty(asciiFold(address.addressLine2())));
        payload.put("zip", address.zipCode());
        payload.put("locale", localeForCountry(address.countryIsoCode()));
        /* Pole opcjonalne: dla krajów, których drzewo nie ma identyfikatorów,
           AliExpressowi wystarczają same nazwy wzięte z tego drzewa. */
        if (location != null && location.cityId() != null) {
            payload.put("location_tree_address_id", location.cityId());
        }
        log.info(
                "Prepared AliExpress delivery address country={} phoneCountry={} provincePresent={} cityPresent={} zipPresent={} locationTreeAddressResolved={}",
                address.countryIsoCode(),
                phoneCountry,
                address.province() != null && !address.province().isBlank(),
                address.city() != null && !address.city().isBlank(),
                address.zipCode() != null && !address.zipCode().isBlank(),
                location != null
        );
        return payload;
    }

    private AddressLocation resolveAddressLocation(CustomerShippingAddress address) {
        if (address.province() == null || address.province().isBlank() || address.city() == null || address.city().isBlank()) {
            throw new AliExpressAddressResolutionException(address.countryIsoCode(), address.province(), address.city());
        }
        List<String> locales = List.of(localeForCountry(address.countryIsoCode()), "en_US");
        boolean addressTreeAvailable = false;
        // Dopasowanie nazwy z nawiasu to wynik rezerwowy: pełna nazwa w dowolnej wersji językowej ma pierwszeństwo.
        // Rozstrzyga pierwsza wersja, w której coś pasuje; kilka pasujących węzłów to brak wyboru.
        AddressLocation partMatch = null;
        boolean partDecided = false;
        for (String locale : locales.stream().distinct().toList()) {
            try {
                JsonNode provinces = addressTreeRoot(address.countryIsoCode(), locale);
                if (!directAddressNodes(provinces).isEmpty()) {
                    addressTreeAvailable = true;
                }
                JsonNode province = findAddressNode(provinces, addressNameCandidates(address.province()));
                if (province == null) {
                    continue;
                }
                String provinceId = addressNodeId(province);
                String provinceName = addressNodeName(province);
                if (provinceName == null) {
                    continue;
                }
                JsonNode cities = addressChildren(province);
                JsonNode city = findAddressNode(cities, addressNameCandidates(address.city()));
                if (city == null && !partDecided) {
                    List<JsonNode> parts = new ArrayList<>();
                    collectAddressNodesByPart(cities, normalizeAddressName(address.city()), parts);
                    if (!parts.isEmpty()) {
                        partDecided = true;
                        String partName = parts.size() == 1 ? addressNodeName(parts.getFirst()) : null;
                        if (partName != null) {
                            partMatch = new AddressLocation(provinceId, provinceName, addressNodeId(parts.getFirst()), partName);
                        }
                    }
                }
                if (city == null) {
                    log.warn(
                            "AliExpress address city was not found country={} locale={} provinceId={} provinceName={} cityNormalized={}",
                            address.countryIsoCode(),
                            locale,
                            provinceId,
                            provinceName,
                            normalizeAddressName(address.city())
                    );
                    continue;
                }
                String cityId = addressNodeId(city);
                String cityName = addressNodeName(city);
                if (cityName != null) {
                    log.info(
                            "Resolved AliExpress address location country={} locale={} province={} city={} cityId={}",
                            address.countryIsoCode(),
                            locale,
                            provinceName,
                            cityName,
                            cityId
                    );
                    return new AddressLocation(provinceId, provinceName, cityId, cityName);
                }
            } catch (AliExpressApiException exception) {
                log.warn(
                        "AliExpress address location lookup failed country={} locale={} error={}",
                        address.countryIsoCode(),
                        locale,
                        exception.getMessage()
                );
            }
        }
        if (partMatch != null) {
            log.info(
                    "Resolved AliExpress address location by name in parentheses country={} province={} city={} cityId={}",
                    address.countryIsoCode(),
                    partMatch.provinceName(),
                    partMatch.cityName(),
                    partMatch.cityId()
            );
            return partMatch;
        }
        if (!addressTreeAvailable) {
            log.warn(
                    "AliExpress address tree is empty country={} provinceNormalized={} cityNormalized={}, falling back to text address without location_tree_address_id",
                    address.countryIsoCode(),
                    normalizeAddressName(address.province()),
                    normalizeAddressName(address.city())
            );
            return null;
        }
        log.warn(
                "AliExpress address location could not be resolved country={} provinceNormalized={} cityNormalized={}",
                address.countryIsoCode(),
                normalizeAddressName(address.province()),
                normalizeAddressName(address.city())
        );
        throw new AliExpressAddressResolutionException(address.countryIsoCode(), address.province(), address.city());
    }

    private List<AliExpressAddressNode> addressTreeProvinces(String countryIsoCode) {
        for (String locale : List.of(localeForCountry(countryIsoCode), "en_US").stream().distinct().toList()) {
            List<AliExpressAddressNode> nodes = directAddressNodes(addressTreeRoot(countryIsoCode, locale));
            if (!nodes.isEmpty()) {
                return nodes;
            }
        }
        return List.of();
    }

    private List<AliExpressAddressNode> addressTreeCities(String countryIsoCode, String provinceId) {
        for (String locale : List.of(localeForCountry(countryIsoCode), "en_US").stream().distinct().toList()) {
            JsonNode province = findAddressNodeById(addressTreeRoot(countryIsoCode, locale), provinceId);
            if (province == null) {
                continue;
            }
            List<AliExpressAddressNode> nodes = directAddressNodes(addressChildren(province));
            if (!nodes.isEmpty()) {
                return nodes;
            }
        }
        return List.of();
    }

    private JsonNode addressTreeRoot(String countryIsoCode, String locale) {
        JsonNode response = gateway.execute(AliExpressDropshippingMethods.ADDRESS_TREE, Map.of(
                "countryCode", countryIsoCode,
                "language", locale,
                "isMultiLanguage", "true"
        ));
        throwIfBusinessFailure(response, "AliExpress address tree request rejected");
        JsonNode children = response.findValue("children");
        if (children == null || children.isNull()) {
            return response;
        }
        return parseAddressChildren(children);
    }

    private List<AliExpressAddressNode> directAddressNodes(JsonNode node) {
        if (node == null || node.isNull()) {
            return List.of();
        }
        JsonNode list = node.isArray() ? node : addressChildren(node);
        if (list == null || list.isNull()) {
            return List.of();
        }
        List<AliExpressAddressNode> nodes = new ArrayList<>();
        if (list.isArray()) {
            for (JsonNode item : list) {
                addDirectAddressNode(nodes, item);
            }
        } else {
            addDirectAddressNode(nodes, list);
        }
        return nodes;
    }

    private void addDirectAddressNode(List<AliExpressAddressNode> nodes, JsonNode node) {
        String id = addressNodeId(node);
        String name = addressNodeName(node);
        if (id != null && name != null) {
            nodes.add(new AliExpressAddressNode(id, name));
        }
    }

    private JsonNode findAddressNode(JsonNode node, List<String> candidates) {
        if (node == null || node.isNull()) {
            return null;
        }
        if (node.isObject()) {
            /* Identyfikatora NIE wymagamy. Drzewo adresowe AliExpressu dla
               Polski niesie wyłącznie `name`, `type`, `hasChildren`
               i `children` — żadnego id. Wymóg id sprawiał, że nic się nigdy
               nie dopasowywało, spadaliśmy na surowy tekst ze Stripe'a
               („Województwo pomorskie") i dostawca odrzucał adres. */
            String name = addressNodeName(node);
            if (name != null && candidates.contains(normalizeAddressName(name))) {
                return node;
            }
        }
        if (node.isContainerNode()) {
            for (JsonNode child : node) {
                JsonNode found = findAddressNode(child, candidates);
                if (found != null) {
                    return found;
                }
            }
        }
        return null;
    }

    /* Część miejscowości AliExpress zapisuje jako „Probice (Probice Drugie)": nazwa nadrzędna, a w nawiasie
       właściwa wieś albo przysiółek. Dopasowanie pełnej nazwy jej nie znajduje — w Polsce to ok. 0,6% punktów
       adresowych (PRG: poza drzewem 0,82% punktów, po dopasowaniu nazwy z nawiasu 0,18%).
       Porównujemy z samą nazwą miasta klienta, bez aliasów województw. */
    private void collectAddressNodesByPart(JsonNode node, String city, List<JsonNode> found) {
        if (node == null || node.isNull() || city.isBlank()) {
            return;
        }
        if (node.isObject()) {
            String name = addressNodeName(node);
            Matcher parts = name == null ? null : NAME_WITH_PART.matcher(name);
            if (parts != null && parts.matches()) {
                for (String part : parts.group(2).split("\\s*[,;/]\\s*")) {
                    if (city.equals(normalizeAddressName(part))) {
                        found.add(node);
                        break;
                    }
                }
            }
        }
        JsonNode children = node.isObject() ? addressChildren(node) : node;
        if (children != null && children.isContainerNode()) {
            for (JsonNode child : children) {
                collectAddressNodesByPart(child, city, found);
            }
        }
    }

    private JsonNode findAddressNodeById(JsonNode node, String expectedId) {
        if (node == null || node.isNull() || expectedId == null) {
            return null;
        }
        if (node.isObject() && expectedId.equals(addressNodeId(node))) {
            return node;
        }
        JsonNode children = node.isObject() ? addressChildren(node) : node;
        if (children != null && children.isContainerNode()) {
            for (JsonNode child : children) {
                JsonNode found = findAddressNodeById(child, expectedId);
                if (found != null) {
                    return found;
                }
            }
        }
        return null;
    }

    private JsonNode addressChildren(JsonNode node) {
        if (node == null || node.isNull()) {
            return null;
        }
        JsonNode children = firstDirectNode(node, "children", "child", "childrens", "childrenAddress", "children_address");
        if (children != null) {
            return parseAddressChildren(children);
        }
        JsonNode nodes = firstDirectNode(node, "nodes", "list", "items", "addresses");
        return nodes == null ? null : parseAddressChildren(nodes);
    }

    private JsonNode parseAddressChildren(JsonNode children) {
        if (children == null || children.isNull()) {
            return children;
        }
        if (children.isTextual()) {
            try {
                return ADDRESS_TREE_MAPPER.readTree(children.asText());
            } catch (Exception exception) {
                log.warn("AliExpress address children field is not valid JSON");
                return children;
            }
        }
        return children;
    }

    private String addressNodeId(JsonNode node) {
        return firstDirectText(node, "id", "code", "addressCode", "address_code", "areaId", "area_id", "value");
    }

    private String addressNodeName(JsonNode node) {
        String name = firstDirectText(node, "name", "label", "displayName", "display_name", "localName", "local_name", "enName", "en_name");
        if (name != null) {
            return name;
        }
        JsonNode names = firstDirectNode(node, "names", "multiLanguageNames", "multi_language_names");
        if (names != null && names.isObject()) {
            var fields = names.fields();
            while (fields.hasNext()) {
                JsonNode value = fields.next().getValue();
                if (value != null && value.isValueNode() && !value.asText().isBlank()) {
                    return value.asText();
                }
            }
        }
        return null;
    }

    /**
     * Nazwy, pod którymi to samo miejsce może występować w drzewie AliExpressu.
     *
     * <p>Stripe podaje województwo pełną nazwą urzędową („Województwo
     * pomorskie"), a AliExpress zna je jako „Pomorskie". Bez zdjęcia przedrostka
     * nie zgadza się ani nazwa wprost, ani żaden alias — bo tablica aliasów
     * jest kluczowana samą nazwą województwa.
     */
    private List<String> addressNameCandidates(String value) {
        List<String> candidates = new ArrayList<>();
        for (String form : List.of(normalizeAddressName(value), normalizeAddressName(stripProvincePrefix(value)))) {
            if (form.isBlank() || candidates.contains(form)) {
                continue;
            }
            candidates.add(form);
            polishProvinceAliases().getOrDefault(form, List.of())
                    .forEach(alias -> candidates.add(normalizeAddressName(alias)));
        }
        return candidates.stream().distinct().toList();
    }

    /** „Województwo pomorskie", „woj. pomorskie" → „pomorskie". */
    private String stripProvincePrefix(String value) {
        if (value == null) {
            return "";
        }
        return value.replaceFirst("(?i)^\\s*(wojew[oó]dztwo|woj\\.?)\\s+", "").trim();
    }

    private Map<String, List<String>> polishProvinceAliases() {
        return Map.ofEntries(
                Map.entry("dolnoslaskie", List.of("Lower Silesian", "Lower Silesian Voivodeship")),
                Map.entry("kujawsko pomorskie", List.of("Kuyavian-Pomeranian", "Kuyavian-Pomeranian Voivodeship")),
                Map.entry("lubelskie", List.of("Lublin", "Lublin Voivodeship")),
                Map.entry("lubuskie", List.of("Lubusz", "Lubusz Voivodeship")),
                Map.entry("lodzkie", List.of("Lodz", "Lodz Voivodeship")),
                Map.entry("malopolskie", List.of("Lesser Poland", "Lesser Poland Voivodeship")),
                Map.entry("mazowieckie", List.of("Masovian", "Masovian Voivodeship")),
                Map.entry("opolskie", List.of("Opole", "Opole Voivodeship")),
                Map.entry("podkarpackie", List.of("Subcarpathian", "Subcarpathian Voivodeship")),
                Map.entry("podlaskie", List.of("Podlaskie", "Podlaskie Voivodeship")),
                Map.entry("pomorskie", List.of("Pomeranian", "Pomeranian Voivodeship")),
                Map.entry("slaskie", List.of("Silesian", "Silesian Voivodeship")),
                Map.entry("swietokrzyskie", List.of("Swietokrzyskie", "Holy Cross", "Holy Cross Voivodeship")),
                Map.entry("warminsko mazurskie", List.of("Warmian-Masurian", "Warmian-Masurian Voivodeship")),
                Map.entry("wielkopolskie", List.of("Greater Poland", "Greater Poland Voivodeship")),
                Map.entry("zachodniopomorskie", List.of("West Pomeranian", "West Pomeranian Voivodeship"))
        );
    }

    private String normalizeAddressName(String value) {
        if (value == null) {
            return "";
        }
        return asciiFold(value)
                .toLowerCase(Locale.ROOT)
                .replaceAll("[^a-z0-9]+", " ")
                .trim();
    }

    private String asciiFold(String value) {
        if (value == null) {
            return null;
        }
        return Normalizer.normalize(value, Normalizer.Form.NFD)
                .replaceAll("\\p{M}", "")
                .replace("ł", "l")
                .replace("Ł", "L");
    }

    private String phoneCountryCode(String countryIsoCode) {
        // Rynki europejskie: numer kierunkowy każdego kraju dostawy obsługiwanego przez sklepy.
        return switch (countryIsoCode) {
            case "PL" -> "48";
            case "DE" -> "49";
            case "CZ" -> "420";
            case "SK" -> "421";
            case "GB" -> "44";
            case "US" -> "1";
            case "AT" -> "43";
            case "CH" -> "41";
            case "FR" -> "33";
            case "BE" -> "32";
            case "NL" -> "31";
            case "LU" -> "352";
            case "IT" -> "39";
            case "ES" -> "34";
            case "PT" -> "351";
            case "IE" -> "353";
            case "HU" -> "36";
            case "RO" -> "40";
            case "BG" -> "359";
            case "SE" -> "46";
            case "DK" -> "45";
            case "NO" -> "47";
            case "FI" -> "358";
            case "EE" -> "372";
            case "LV" -> "371";
            case "LT" -> "370";
            case "HR" -> "385";
            case "SI" -> "386";
            case "GR" -> "30";
            default -> "";
        };
    }

    private String mobileNumberWithoutCountryCode(String phoneNumber, String phoneCountry) {
        String digits = phoneNumber == null ? "" : phoneNumber.replaceAll("\\D", "");
        if (phoneCountry != null && !phoneCountry.isBlank() && digits.startsWith(phoneCountry) && digits.length() > phoneCountry.length()) {
            return digits.substring(phoneCountry.length());
        }
        return digits;
    }

    private String localeForCountry(String countryIsoCode) {
        return switch (countryIsoCode) {
            case "PL" -> "pl_PL";
            case "DE" -> "de_DE";
            case "CZ" -> "cs_CZ";
            case "SK" -> "sk_SK";
            case "GB" -> "en_GB";
            case "US" -> "en_US";
            case "AT" -> "de_AT";
            case "CH" -> "de_CH";
            case "FR" -> "fr_FR";
            case "BE" -> "fr_BE";
            case "NL" -> "nl_NL";
            case "IT" -> "it_IT";
            case "ES" -> "es_ES";
            case "PT" -> "pt_PT";
            case "IE" -> "en_IE";
            case "HU" -> "hu_HU";
            case "RO" -> "ro_RO";
            case "SE" -> "sv_SE";
            case "DK" -> "da_DK";
            case "NO" -> "nb_NO";
            case "FI" -> "fi_FI";
            default -> "en_US";
        };
    }

    private Map<String, Object> toProductItemPayload(
            String productId,
            String skuAttr,
            int quantity,
            String logisticsServiceName
    ) {
        Map<String, Object> item = new LinkedHashMap<>();
        item.put("product_id", productId);
        item.put("sku_attr", skuAttr);
        item.put("product_count", quantity);
        if (logisticsServiceName != null && !logisticsServiceName.isBlank()) {
            item.put("logistics_service_name", logisticsServiceName);
        }
        return item;
    }

    private String findFirstText(JsonNode node, String... fieldNames) {
        if (node == null) {
            return null;
        }
        for (String fieldName : fieldNames) {
            JsonNode value = node.findValue(fieldName);
            if (value != null && !value.isNull()) {
                if (value.isArray() && !value.isEmpty()) {
                    value = value.get(0);
                }
                if (value.isValueNode() && !value.asText().isBlank()) {
                    return value.asText();
                }
            }
        }
        return null;
    }

    private String firstDirectText(JsonNode node, String... fieldNames) {
        if (node == null || !node.isObject()) {
            return null;
        }
        for (String fieldName : fieldNames) {
            JsonNode value = node.get(fieldName);
            if (value != null && !value.isNull() && value.isValueNode() && !value.asText().isBlank()) {
                return value.asText();
            }
        }
        return null;
    }

    private JsonNode firstDirectNode(JsonNode node, String... fieldNames) {
        if (node == null || !node.isObject()) {
            return null;
        }
        for (String fieldName : fieldNames) {
            JsonNode value = node.get(fieldName);
            if (value != null && !value.isNull()) {
                return value;
            }
        }
        return null;
    }

    private Integer firstInteger(JsonNode node, String... fieldNames) {
        String value = firstDirectText(node, fieldNames);
        if (value == null) {
            return null;
        }
        try {
            return new java.math.BigDecimal(value).intValue();
        } catch (NumberFormatException ignored) {
            return null;
        }
    }

    private Boolean firstBoolean(JsonNode node, String... fieldNames) {
        String value = firstDirectText(node, fieldNames);
        if (value == null) {
            return null;
        }
        if ("true".equalsIgnoreCase(value)) {
            return true;
        }
        if ("false".equalsIgnoreCase(value)) {
            return false;
        }
        return null;
    }

    private List<AliExpressShippingOption> shippingOptions(JsonNode response) {
        JsonNode list = response.findValue("aeop_freight_calculate_result_for_buyer_dto");
        if (list == null) {
            list = response.findValue("aeop_freight_calculate_result_for_buyer_d_t_o_list");
        }
        if (list == null) {
            list = response.findValue("aeopFreightCalculateResultForBuyerDTOList");
        }
        if (list == null || list.isNull()) {
            return List.of();
        }
        List<AliExpressShippingOption> options = new ArrayList<>();
        if (list.isArray()) {
            for (JsonNode item : list) {
                addShippingOption(options, item);
            }
        } else if (list.isObject()) {
            JsonNode nested = list.findValue("aeop_freight_calculate_result_for_buyer_dto");
            if (nested == null) {
                nested = list.findValue("aeopFreightCalculateResultForBuyerDTO");
            }
            if (nested != null && nested.isArray()) {
                for (JsonNode item : nested) {
                    addShippingOption(options, item);
                }
            } else if (nested != null && nested.isObject()) {
                addShippingOption(options, nested);
            } else {
                addShippingOption(options, list);
            }
        } else {
            addShippingOption(options, list);
        }
        return options;
    }

    private List<AliExpressDeliveryOption> deliveryOptions(JsonNode response) {
        JsonNode list = response.findValue("delivery_option_d_t_o");
        if (list == null) {
            list = response.findValue("deliveryOptionDTO");
        }
        if (list == null) {
            list = response.findValue("delivery_options");
        }
        List<AliExpressDeliveryOption> options = new ArrayList<>();
        if (list == null || list.isNull()) {
            return options;
        }
        Iterable<JsonNode> items = list.isArray() ? list : List.of(list);
        for (JsonNode item : items) {
            String code = firstDirectText(item, "code", "service_name", "serviceName");
            if (code == null) {
                continue;
            }
            options.add(new AliExpressDeliveryOption(
                    code,
                    // „AliExpress Selection Standard Fast for Special Goods\n” — AliExpress dokleja znak nowej linii.
                    trimmed(firstDirectText(item, "company")),
                    firstInteger(item, "min_delivery_days", "minDeliveryDays"),
                    firstInteger(item, "max_delivery_days", "maxDeliveryDays"),
                    firstDirectText(item, "delivery_date_desc", "deliveryDateDesc"),
                    firstDirectText(item, "shipping_fee_cent", "shippingFeeCent"),
                    firstDirectText(item, "shipping_fee_format", "shippingFeeFormat"),
                    firstDirectText(item, "shipping_fee_currency", "shippingFeeCurrency"),
                    firstBoolean(item, "free_shipping", "freeShipping"),
                    firstDirectText(item, "ship_from_country", "shipFromCountry")
            ));
        }
        return options;
    }

    private static String trimmed(String value) {
        return value == null ? null : value.strip();
    }

    private void addShippingOption(List<AliExpressShippingOption> options, JsonNode item) {
        String serviceName = findFirstText(item, "service_name", "serviceName");
        if (serviceName == null) {
            return;
        }
        JsonNode freight = item.findValue("freight");
        options.add(new AliExpressShippingOption(
                serviceName,
                findFirstText(item, "estimated_delivery_time", "estimatedDeliveryTime"),
                decimalText(freight, "amount"),
                findFirstText(freight, "currency_code", "currencyCode"),
                findFirstText(item, "error_code", "errorCode"),
                findFirstText(item, "error_desc", "errorDesc", "error_description", "errorDescription")
        ));
    }

    private BigDecimal decimalText(JsonNode node, String fieldName) {
        String value = findFirstText(node, fieldName);
        if (value == null) {
            return null;
        }
        try {
            return new BigDecimal(value);
        } catch (NumberFormatException exception) {
            return null;
        }
    }

    private void throwIfBusinessFailure(JsonNode response, String message) {
        JsonNode errorResponse = response == null ? null : response.findValue("error_response");
        if (errorResponse != null && !errorResponse.isNull()) {
            throwBusinessFailure(message + describeBusinessError(errorResponse));
        }
        Boolean success = findFirstBoolean(response, "success", "is_success", "result_success", "ok");
        if (Boolean.FALSE.equals(success)) {
            throwBusinessFailure(message + describeBusinessError(response));
        }
    }

    private void throwBusinessFailure(String message) {
        if (AliExpressDeliveryAddressRejectedException.matches(message)) {
            throw new AliExpressDeliveryAddressRejectedException(message);
        }
        throw new AliExpressApiException(message);
    }

    private Boolean findFirstBoolean(JsonNode node, String... fieldNames) {
        if (node == null) {
            return null;
        }
        for (String fieldName : fieldNames) {
            JsonNode value = node.findValue(fieldName);
            if (value != null && !value.isNull()) {
                if (value.isBoolean()) {
                    return value.asBoolean();
                }
                if (value.isTextual() && ("true".equalsIgnoreCase(value.asText()) || "false".equalsIgnoreCase(value.asText()))) {
                    return Boolean.parseBoolean(value.asText());
                }
            }
        }
        return null;
    }

    private String describeBusinessError(JsonNode response) {
        String code = findFirstText(response, "code", "error_code", "errorCode", "sub_code", "subCode");
        /* `error_desc` to pole, w którym AliExpress zwraca powód odmowy przy
           odpowiedziach `success:false` (np. „skuId is need"). Bez niego na
           liście opis błędu wychodził pusty i w logach zostawał sam requestId —
           czyli awaria bez żadnej wskazówki, co ją wywołało. */
        String message = findFirstText(
                response, "msg", "message", "error_message", "errorMessage", "sub_msg", "subMsg", "error_desc");
        String requestId = findFirstText(response, "request_id", "requestId");
        if (code == null && message == null && requestId == null) {
            return "";
        }
        StringBuilder description = new StringBuilder(": ");
        if (code != null) {
            description.append(code);
        }
        if (message != null) {
            if (code != null) {
                description.append(" - ");
            }
            description.append(message);
        }
        if (requestId != null) {
            description.append(" (requestId=").append(requestId).append(")");
        }
        return description.toString();
    }

    private String requestId(JsonNode response) {
        return findFirstText(response, "request_id", "requestId");
    }

    private boolean containsText(JsonNode node, String expected, String... fieldNames) {
        if (node == null || expected == null) {
            return false;
        }
        if (node.isObject() && containsDirectText(node, expected, fieldNames)) {
            return true;
        }
        if (node.isContainerNode()) {
            for (JsonNode child : node) {
                if (containsText(child, expected, fieldNames)) {
                    return true;
                }
            }
        }
        return false;
    }

    private boolean containsDirectText(JsonNode node, String expected, String... fieldNames) {
        if (node == null || expected == null || !node.isObject()) {
            return false;
        }
        for (String fieldName : fieldNames) {
            JsonNode value = node.get(fieldName);
            if (value != null && !value.isNull() && expected.equals(value.asText())) {
                return true;
            }
        }
        return false;
    }

    private String valueOrEmpty(String value) {
        return value == null ? "" : value;
    }

    private void putIfPresent(Map<String, Object> payload, String key, String value) {
        if (value != null && !value.isBlank()) {
            payload.put(key, value);
        }
    }

    private record AddressLocation(String provinceId, String provinceName, String cityId, String cityName) {
    }
}
