package dev.aidropshipping.aliexpressexchange.infrastructure.aliexpress;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Deque;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import dev.aidropshipping.aliexpressexchange.domain.model.AliExpressOrderItem;
import dev.aidropshipping.aliexpressexchange.domain.model.AliExpressOrderRequest;
import dev.aidropshipping.aliexpressexchange.domain.model.AliExpressProductId;
import dev.aidropshipping.aliexpressexchange.domain.model.AliExpressShippingOption;
import dev.aidropshipping.aliexpressexchange.domain.model.AliExpressSkuId;
import dev.aidropshipping.aliexpressexchange.domain.model.AliExpressSourceRejectedException;
import dev.aidropshipping.aliexpressexchange.domain.model.CustomerShippingAddress;
import dev.aidropshipping.aliexpressexchange.domain.model.PlacedAliExpressOrder;
import dev.aidropshipping.aliexpressexchange.domain.model.ShipmentTracking;

class AliExpressDropshippingAdapterTest {

    private final ObjectMapper objectMapper = new ObjectMapper();

    @Test
    void pricesVariantsForTheRequestedDestinationCountry() throws Exception {
        CapturingGateway gateway = new CapturingGateway(List.of(objectMapper.readTree("""
                {"result":{"ae_item_sku_info_dtos":[{"sku_id":"12000000000001","sku_attr":"14:10","offer_sale_price":"3.90","currency_code":"USD","sku_available_stock":7}]}}
                """)));
        var variants = new AliExpressDropshippingAdapter(gateway).getProductVariants(new AliExpressProductId("10050000000001"), "DE");
        assertThat(gateway.businessParams).containsEntry("ship_to_country", "DE");
        assertThat(variants).hasSize(1);
        assertThat(variants.get(0).skuId()).isEqualTo("12000000000001");
    }

    @Test
    void returnsSupplierDescriptionPropertiesAndMediaWithoutInventingMissingFields() throws Exception {
        CapturingGateway gateway = new CapturingGateway(List.of(objectMapper.readTree("""
                {"result":{"ae_item_base_info_dto":{"subject":"Jar opener","detail":"<p>Silicone jaw</p>"},
                  "ae_item_properties":[{"attr_name":"Material","attr_value":"Silicone"}],
                  "ae_multimedia_info_dto":{"image_urls":"https://cdn.test/one.jpg;https://cdn.test/two.jpg;https://cdn.test/one.jpg",
                    "ae_video_dtos":[{"media_url":"https://cdn.test/demo.mp4"}]},
                  "ae_item_sku_info_dtos":[{"sku_id":"12000000000001","sku_attr":"14:10","sku_price":"3.20","currency_code":"USD"}]}}
                """)));
        var details = new AliExpressDropshippingAdapter(gateway).getProductDetails(new AliExpressProductId("10050000000001"));
        assertThat(details.title()).isEqualTo("Jar opener");
        assertThat(details.descriptionHtml()).contains("Silicone jaw");
        assertThat(details.properties()).containsExactly(Map.of("name","Material","value","Silicone"));
        assertThat(details.imageUrls()).containsExactly("https://cdn.test/one.jpg","https://cdn.test/two.jpg");
        assertThat(details.videoUrls()).containsExactly("https://cdn.test/demo.mp4");
        assertThat(details.variants()).hasSize(1);
        assertThat(gateway.businessParams).containsEntry("ship_to_country","PL");
        assertThat(details.averageRating()).isNull();
        assertThat(details.reviewCount()).isNull();
        assertThat(details.ordersCount()).isNull();
        assertThat(details.store()).isNull();
    }

    @Test
    void returnsProductRatingOrdersAndStoreRatingsAsReportedByAliExpress() throws Exception {
        CapturingGateway gateway = new CapturingGateway(List.of(objectMapper.readTree("""
                {"result":{"ae_item_base_info_dto":{"subject":"Shower filter","avg_evaluation_rating":"4.8","evaluation_count":"1,234","sales_count":"5000+"},
                  "ae_store_info":{"store_id":912345,"store_name":"Clean Water Store","item_as_described_rating":"4.9",
                    "communication_rating":"4.8","shipping_speed_rating":"4.7"},
                  "ae_item_sku_info_dtos":[{"sku_id":"12000000000001","sku_attr":"14:10","sku_price":"3.20","currency_code":"USD"}]}}
                """)));
        var details = new AliExpressDropshippingAdapter(gateway).getProductDetails(new AliExpressProductId("10050000000001"));
        assertThat(details.averageRating()).isEqualByComparingTo("4.8");
        assertThat(details.reviewCount()).isEqualTo(1234);
        assertThat(details.ordersCount()).isEqualTo(5000);
        assertThat(details.store().storeId()).isEqualTo("912345");
        assertThat(details.store().storeName()).isEqualTo("Clean Water Store");
        assertThat(details.store().itemAsDescribedRating()).isEqualByComparingTo("4.9");
        assertThat(details.store().communicationRating()).isEqualByComparingTo("4.8");
        assertThat(details.store().shippingSpeedRating()).isEqualByComparingTo("4.7");
    }

    @Test
    void sendsPlaceOrderRequestToAliExpressGateway() throws Exception {
        CapturingGateway gateway = new CapturingGateway(placeOrderResponses(objectMapper.readTree("""
                {
                  "aliexpress_trade_buy_placeorder_response": {
                    "result": {
                      "order_list": [
                        123456789
                      ]
                    }
                  }
                }
                """)));
        AliExpressDropshippingAdapter adapter = new AliExpressDropshippingAdapter(gateway);

        PlacedAliExpressOrder result = adapter.placeOrder(orderRequest());

        assertThat(result.aliExpressOrderId()).isEqualTo("123456789");
        assertThat(gateway.method).isEqualTo("aliexpress.trade.buy.placeorder");
        assertThat(gateway.businessParams).containsKey("param_place_order_request4_open_api_d_t_o");
        Map<?, ?> placeOrderPayload = (Map<?, ?>) gateway.businessParams.get("param_place_order_request4_open_api_d_t_o");
        assertThat(placeOrderPayload.get("out_order_id")).isEqualTo("store-order-1");
        @SuppressWarnings("unchecked")
        Map<String, Object> addressPayload = (Map<String, Object>) placeOrderPayload.get("logistics_address");
        assertThat(addressPayload)
                .containsEntry("contact_person", "Jan Kowalski")
                .containsEntry("full_name", "Jan Kowalski")
                .containsEntry("country", "PL")
                .containsEntry("phone_country", "48")
                .containsEntry("mobile_no", "123123123")
                .containsEntry("locale", "pl_PL")
                .containsEntry("province", "Pomorskie")
                .containsEntry("city", "Gdansk")
                .containsEntry("address", "Polna 5")
                .containsEntry("zip", "80-827")
                .containsEntry("location_tree_address_id", "333");
        assertThat((List<?>) placeOrderPayload.get("product_items")).singleElement().satisfies(item -> {
            Map<?, ?> itemPayload = (Map<?, ?>) item;
            assertThat(itemPayload.get("product_id")).isEqualTo("100500123");
            assertThat(itemPayload.get("sku_attr")).isEqualTo("14:200300456");
            assertThat(itemPayload.get("product_count")).isEqualTo(2);
        });
    }

    @Test
    void sendsDsOrderCreateWithTryToPayWhenEnabled() throws Exception {
        CapturingGateway gateway = new CapturingGateway(List.of(
                addressTreeResponse(),
                objectMapper.readTree("""
                        {
                          "aliexpress_ds_order_create_response": {
                            "result": {
                              "is_success": true,
                              "order_list": [
                                987654321
                              ]
                            }
                          }
                        }
                        """)
        ));
        AliExpressDropshippingAdapter adapter = new AliExpressDropshippingAdapter(
                gateway,
                new AliExpressOrderCreateProperties(true, "pln")
        );

        PlacedAliExpressOrder result = adapter.placeOrder(orderRequest());

        assertThat(result.aliExpressOrderId()).isEqualTo("987654321");
        assertThat(gateway.calls).extracting(call -> call.method)
                .containsExactly(
                        "aliexpress.ds.address.get",
                        "aliexpress.ds.order.create"
                );
        assertThat(gateway.businessParams).containsKey("ds_extend_request");
        Map<String, Object> dsExtendRequest = (Map<String, Object>) gateway.businessParams.get("ds_extend_request");
        Map<String, Object> payment = (Map<String, Object>) dsExtendRequest.get("payment");
        assertThat(payment)
                .containsEntry("pay_currency", "PLN")
                .containsEntry("try_to_pay", "true");
        assertThat(gateway.businessParams).containsKey("param_place_order_request4_open_api_d_t_o");
        @SuppressWarnings("unchecked")
        Map<String, Object> placeOrderPayload =
                (Map<String, Object>) gateway.businessParams.get("param_place_order_request4_open_api_d_t_o");
        @SuppressWarnings("unchecked")
        List<Map<String, Object>> productItems = (List<Map<String, Object>>) placeOrderPayload.get("product_items");
        assertThat(placeOrderPayload.get("out_order_id")).isEqualTo("store-order-1");
        assertThat(productItems).singleElement().satisfies(item -> {
            assertThat(item.get("product_id")).isEqualTo("100500123");
            assertThat(item.get("sku_attr")).isEqualTo("14:200300456");
            assertThat(item.get("product_count")).isEqualTo(2);
            assertThat(item.get("logistics_service_name")).isEqualTo("AliExpress Standard Shipping");
        });
    }

    @Test
    void resolvesSkuIdToSkuAttrBeforePlacingOrder() throws Exception {
        CapturingGateway gateway = new CapturingGateway(List.of(
                objectMapper.readTree("""
                {
                  "aliexpress_ds_product_get_response": {
                    "result": {
                      "product_id": "1005000000000001",
                      "skuPaths": [
                        {
                          "skuId": 12000000000000001,
                          "skuIdStr": "12000000000000001",
                          "skuAttr": "14:200002130#Black 1Pcs"
                        }
                      ]
                    }
                  }
                }
                """),
                addressTreeResponse(),
                objectMapper.readTree("""
                {
                  "aliexpress_trade_buy_placeorder_response": {
                    "result": {
                      "order_list": [
                        123456789
                      ]
                    }
                  }
                }
                """)
        ));
        AliExpressDropshippingAdapter adapter = new AliExpressDropshippingAdapter(gateway);

        PlacedAliExpressOrder result = adapter.placeOrder(orderRequest(
                "1005000000000001",
                "12000000000000001"
        ));

        assertThat(result.aliExpressOrderId()).isEqualTo("123456789");
        assertThat(gateway.calls).extracting(call -> call.method)
                .containsExactly(
                        "aliexpress.ds.product.get",
                        "aliexpress.ds.address.get",
                        "aliexpress.trade.buy.placeorder"
                );
        Map<String, Object> productPayload = gateway.calls.get(0).businessParams;
        assertThat(productPayload)
                .containsEntry("product_id", "1005000000000001")
                .containsEntry("ship_to_country", "PL");
        Map<?, ?> placeOrderPayload = (Map<?, ?>) gateway.calls.get(2).businessParams
                .get("param_place_order_request4_open_api_d_t_o");
        assertThat((List<?>) placeOrderPayload.get("product_items")).singleElement().satisfies(item -> {
            Map<?, ?> itemPayload = (Map<?, ?>) item;
            assertThat(itemPayload.get("sku_attr")).isEqualTo("14:200002130");
        });
    }

    @Test
    void keepsEveryPropertyOfAMultiAttributeVariant() throws Exception {
        // Wariant z dwiema cechami, a etykieta „#Green Suit"
        // stoi w ŚRODKU ciągu. Ucinanie od pierwszego krzyżyka zostawiało samą
        // pierwszą cechę, a AliExpress odrzucał zamówienie komunikatem
        // SKU_NOT_EXIST_SUPER_LINK — bo taki ciąg nie wskazuje wariantu.
        CapturingGateway gateway = new CapturingGateway(List.of(
                objectMapper.readTree("""
                {
                  "result": {
                    "ae_item_sku_info_dtos": [
                      {
                        "sku_id": "12000000000000021",
                        "sku_attr": "14:200661158#Green Suit;200007763:201336100"
                      }
                    ]
                  }
                }
                """),
                addressTreeResponse(),
                objectMapper.readTree("""
                {
                  "aliexpress_trade_buy_placeorder_response": {
                    "result": { "order_list": [ 987654321 ] }
                  }
                }
                """)
        ));
        AliExpressDropshippingAdapter adapter = new AliExpressDropshippingAdapter(gateway);

        adapter.placeOrder(orderRequest("1005000000000004", "12000000000000021"));

        Map<?, ?> placeOrderPayload = (Map<?, ?>) gateway.calls.get(2).businessParams
                .get("param_place_order_request4_open_api_d_t_o");
        assertThat((List<?>) placeOrderPayload.get("product_items")).singleElement().satisfies(item ->
                assertThat(((Map<?, ?>) item).get("sku_attr"))
                        .isEqualTo("14:200661158;200007763:201336100"));
    }

    @Test
    void matchesAddressByNameWhenAliExpressTreeHasNoIds() throws Exception {
        // Drzewo adresów dla Polski nie ma identyfikatorów, więc dopasowanie
        // musi iść po nazwie; inaczej AliExpress odrzuca zamówienie z
        // B_DROPSHIPPER_DELIVERY_ADDRESS_VALIDATE_FAIL.
        CapturingGateway gateway = new CapturingGateway(List.of(
                objectMapper.readTree("""
                {
                  "result": {
                    "ae_item_sku_info_dtos": [
                      { "sku_id": "12000000000000021", "sku_attr": "14:200661158#Green Suit" }
                    ]
                  }
                }
                """),
                realAddressTreeResponse(),
                objectMapper.readTree("""
                { "aliexpress_trade_buy_placeorder_response": { "result": { "order_list": [ 5 ] } } }
                """)
        ));
        AliExpressDropshippingAdapter adapter = new AliExpressDropshippingAdapter(gateway);

        adapter.placeOrder(new AliExpressOrderRequest(
                "store-order-1",
                new CustomerShippingAddress(
                        "Jan Kowalski", "+48123123123", "jan@example.com", "PL",
                        // Stripe podaje pełną nazwę urzędową; AliExpress zna „Pomorskie".
                        "Województwo pomorskie", "Gdańsk",
                        "Polna 5", "", "80-827"),
                List.of(new AliExpressOrderItem(
                        new AliExpressProductId("1005000000000004"),
                        new AliExpressSkuId("12000000000000021"), 1, "CAINIAO_FULFILLMENT_STD"))));

        Map<?, ?> payload = (Map<?, ?>) gateway.calls.get(2).businessParams
                .get("param_place_order_request4_open_api_d_t_o");
        Map<?, ?> addressPayload = (Map<?, ?>) payload.get("logistics_address");
        assertThat(addressPayload.get("province")).isEqualTo("Pomorskie");
        assertThat(addressPayload.get("city")).isEqualTo("Gdansk");
        // Bez identyfikatora w drzewie nie wysyłamy pustego pola.
        assertThat(addressPayload.containsKey("location_tree_address_id")).isFalse();
    }

    @Test
    void matchesVillageWrittenInParenthesesOfAliExpressLocality() throws Exception {
        // Drzewo AliExpressu zapisuje część wsi jako „Nadrzędna (Wieś)": pełna nazwa „Próbice Drugie" go nie trafia.
        JsonNode tree = treeWith("Slaskie", List.of(Map.of("name", "Olsztyn", "type", "CITY", "children", List.of(
                Map.of("name", "Probice (Probice Drugie)", "type", "TOWN"),
                Map.of("name", "Probice (Probice Pierwsze)", "type", "TOWN")))));
        // Dwie wersje językowe drzewa: pełna nazwa w drugiej miałaby pierwszeństwo przed nazwą z nawiasu.
        CapturingGateway gateway = new CapturingGateway(List.of(tree, tree, placeOrderSuccess()));
        AliExpressDropshippingAdapter adapter = new AliExpressDropshippingAdapter(gateway);

        adapter.placeOrder(orderRequestTo("Śląskie", "Próbice Drugie", "Wzorcowa 5", "42-990"));

        Map<?, ?> payload = (Map<?, ?>) gateway.calls.get(2).businessParams.get("param_place_order_request4_open_api_d_t_o");
        Map<?, ?> addressPayload = (Map<?, ?>) payload.get("logistics_address");
        assertThat(addressPayload.get("province")).isEqualTo("Slaskie");
        assertThat(addressPayload.get("city")).isEqualTo("Probice (Probice Drugie)");
    }

    @Test
    void matchesEveryNameListedInParenthesesWhateverTheSeparator() throws Exception {
        for (String name : List.of("Probice (Probice Pierwsze, Probice Drugie)", "Probice (Probice Pierwsze; Probice Drugie)",
                "Probice (Probice Pierwsze / Probice Drugie)")) {
            JsonNode tree = treeWith("Slaskie", List.of(Map.of("name", name, "type", "TOWN")));
            CapturingGateway gateway = new CapturingGateway(List.of(tree, tree, placeOrderSuccess()));

            new AliExpressDropshippingAdapter(gateway).placeOrder(orderRequestTo("Śląskie", "Próbice Drugie", "Wzorcowa 5", "42-990"));

            assertThat(sentCity(gateway, 2)).as(name).isEqualTo(name);
        }
    }

    @Test
    void fullNameInAnotherLanguagePrecedesNameInParentheses() throws Exception {
        CapturingGateway gateway = new CapturingGateway(List.of(
                treeWith("Slaskie", List.of(Map.of("name", "Osada (Nowa Wies)", "type", "TOWN"))),
                treeWith("Slaskie", List.of(Map.of("name", "Nowa Wies", "type", "TOWN"))),
                placeOrderSuccess()));

        new AliExpressDropshippingAdapter(gateway).placeOrder(orderRequestTo("Śląskie", "Nowa Wieś", "Polna 1", "42-200"));

        assertThat(sentCity(gateway, 2)).isEqualTo("Nowa Wies");
    }

    @Test
    void ambiguousNameInParenthesesIsNotSettledByAnotherLanguage() throws Exception {
        CapturingGateway gateway = new CapturingGateway(List.of(
                treeWith("Slaskie", List.of(Map.of("name", "Jazwina (Kuchary)", "type", "TOWN"), Map.of("name", "Owiesno (Kuchary)", "type", "TOWN"))),
                treeWith("Slaskie", List.of(Map.of("name", "Jazwina (Kuchary)", "type", "TOWN"))),
                placeOrderSuccess()));

        new AliExpressDropshippingAdapter(gateway).placeOrder(orderRequestTo("Śląskie", "Kuchary", "Polna 1", "42-200"));

        assertThat(sentCity(gateway, 2)).isEqualTo("Kuchary");
    }

    @Test
    void provinceAliasIsNotMatchedAgainstNameInParentheses() throws Exception {
        CapturingGateway gateway = new CapturingGateway(List.of(
                treeWith("Lubelskie", List.of(Map.of("name", "Osada (Lublin)", "type", "TOWN"))),
                treeWith("Lubelskie", List.of(Map.of("name", "Osada (Lublin)", "type", "TOWN"))),
                placeOrderSuccess()));

        new AliExpressDropshippingAdapter(gateway).placeOrder(orderRequestTo("Lubelskie", "Lubelskie", "Polna 1", "20-001"));

        assertThat(sentCity(gateway, 2)).isEqualTo("Lubelskie");
    }

    private JsonNode placeOrderSuccess() throws Exception {
        return objectMapper.readTree("""
                { "aliexpress_trade_buy_placeorder_response": { "result": { "order_list": [ 5 ] } } }
                """);
    }

    private Object sentCity(CapturingGateway gateway, int call) {
        Map<?, ?> payload = (Map<?, ?>) gateway.calls.get(call).businessParams.get("param_place_order_request4_open_api_d_t_o");
        return ((Map<?, ?>) payload.get("logistics_address")).get("city");
    }

    @Test
    void doesNotGuessBetweenSeveralLocalitiesWithTheSameNameInParentheses() throws Exception {
        List<Map<String, Object>> towns = List.of(
                Map.of("name", "Jazwina (Kuchary)", "type", "TOWN"),
                Map.of("name", "Owiesno (Kuchary)", "type", "TOWN"));
        CapturingGateway gateway = new CapturingGateway(List.of(treeWith("Slaskie", towns), treeWith("Slaskie", towns),
                objectMapper.readTree("""
                { "aliexpress_trade_buy_placeorder_response": { "result": { "order_list": [ 5 ] } } }
                """)));
        AliExpressDropshippingAdapter adapter = new AliExpressDropshippingAdapter(gateway);

        adapter.placeOrder(orderRequestTo("Śląskie", "Kuchary", "Polna 1", "42-200"));

        // Dwie pasujące — bez zgadywania: nazwa klienta tekstem, jak dotąd przy miejscowości spoza drzewa.
        Map<?, ?> payload = (Map<?, ?>) gateway.calls.get(2).businessParams.get("param_place_order_request4_open_api_d_t_o");
        assertThat(((Map<?, ?>) payload.get("logistics_address")).get("city")).isEqualTo("Kuchary");
    }

    private JsonNode treeWith(String province, List<? extends Map<String, ?>> children) throws Exception {
        String tree = objectMapper.writeValueAsString(List.of(Map.of(
                "hasChildren", true, "name", province, "type", "PROVINCE", "children", children)));
        Map<String, Object> response = Map.of("result", Map.of("ret", true, "data", Map.of("country", "PL", "children", tree)));
        return objectMapper.valueToTree(response);
    }

    private AliExpressOrderRequest orderRequestTo(String province, String city, String line1, String zip) {
        return new AliExpressOrderRequest(
                "store-order-1",
                new CustomerShippingAddress("Jan Kowalski", "+48123123123", "jan@example.com", "PL", province, city, line1, "", zip),
                List.of(new AliExpressOrderItem(new AliExpressProductId("100500123"), new AliExpressSkuId("14:200300456"), 1, "AliExpress Standard Shipping")));
    }

    @Test
    void exposesPlaceOrderBusinessFailureMessageFromAliExpressResponse() throws Exception {
        CapturingGateway gateway = new CapturingGateway(placeOrderResponses(objectMapper.readTree("""
                {
                  "aliexpress_trade_buy_placeorder_response": {
                    "result": {
                      "success": false,
                      "error_code": "ORDER_CREATE_FAILED",
                      "error_message": "selected sku cannot be shipped to country",
                      "request_id": "212a000000000000000000001"
                    }
                  }
                }
                """)));
        AliExpressDropshippingAdapter adapter = new AliExpressDropshippingAdapter(gateway);

        assertThatThrownBy(() -> adapter.placeOrder(orderRequest()))
                .isInstanceOf(AliExpressApiException.class)
                .hasMessageContaining("AliExpress place order rejected request")
                .hasMessageContaining("ORDER_CREATE_FAILED")
                .hasMessageContaining("selected sku cannot be shipped to country")
                .hasMessageContaining("212a000000000000000000001");
    }

    @Test
    void classifiesMissingSkuAsSourceRejectionEligibleForFallback() throws Exception {
        CapturingGateway gateway = new CapturingGateway(placeOrderResponses(objectMapper.readTree("""
                {
                  "aliexpress_trade_buy_placeorder_response": {
                    "result": {
                      "success": false,
                      "error_code": "SKU_NOT_EXIST",
                      "error_message": "selected sku no longer exists"
                    }
                  }
                }
                """)));
        AliExpressDropshippingAdapter adapter = new AliExpressDropshippingAdapter(gateway);

        assertThatThrownBy(() -> adapter.placeOrder(orderRequest()))
                .isInstanceOf(AliExpressSourceRejectedException.class)
                .hasMessageContaining("SKU_NOT_EXIST");
    }

    @Test
    void fallsBackToTextAddressWhenAliExpressAddressDictionaryIsEmpty() throws Exception {
        CapturingGateway gateway = new CapturingGateway(List.of(
                emptyAddressNodesResponse(),
                emptyAddressNodesResponse(),
                objectMapper.readTree("""
                        {
                          "aliexpress_trade_buy_placeorder_response": {
                            "result": {
                              "success": true,
                              "order_list": {
                                "number": ["8123456789012345"]
                              }
                            }
                          }
                        }
                        """)
        ));
        AliExpressDropshippingAdapter adapter = new AliExpressDropshippingAdapter(gateway);

        PlacedAliExpressOrder result = adapter.placeOrder(orderRequest());

        assertThat(result.aliExpressOrderId()).isEqualTo("8123456789012345");
        assertThat(gateway.calls).extracting(call -> call.method)
                .containsExactly(
                        "aliexpress.ds.address.get",
                        "aliexpress.ds.address.get",
                        "aliexpress.trade.buy.placeorder"
                );
        Map<?, ?> placeOrderPayload = (Map<?, ?>) gateway.calls.get(2).businessParams
                .get("param_place_order_request4_open_api_d_t_o");
        Map<String, Object> addressPayload = (Map<String, Object>) placeOrderPayload.get("logistics_address");
        assertThat(addressPayload.get("province")).isEqualTo("Pomorskie");
        assertThat(addressPayload.get("city")).isEqualTo("Gdansk");
        assertThat(addressPayload).doesNotContainKey("location_tree_address_id");
    }

    @Test
    void rejectsPlaceOrderWhenDeliveryAddressIsNotFoundInAvailableAliExpressDictionary() throws Exception {
        CapturingGateway gateway = new CapturingGateway(List.of(
                addressTreeWithoutRequestedRegionResponse(),
                addressTreeWithoutRequestedRegionResponse()
        ));
        AliExpressDropshippingAdapter adapter = new AliExpressDropshippingAdapter(gateway);

        assertThatThrownBy(() -> adapter.placeOrder(orderRequest()))
                .isInstanceOf(AliExpressAddressResolutionException.class)
                .hasMessageContaining("AliExpress delivery address was not found");
    }

    @Test
    void readsPlaceOrderIdFromAlternativeOrderIdListResponse() throws Exception {
        CapturingGateway gateway = new CapturingGateway(placeOrderResponses(objectMapper.readTree("""
                {
                  "aliexpress_trade_buy_placeorder_response": {
                    "result": {
                      "success": true,
                      "order_id_list": [
                        "987654321"
                      ]
                    }
                  }
                }
                """)));
        AliExpressDropshippingAdapter adapter = new AliExpressDropshippingAdapter(gateway);

        PlacedAliExpressOrder result = adapter.placeOrder(orderRequest());

        assertThat(result.aliExpressOrderId()).isEqualTo("987654321");
    }

    @Test
    void resolvesCreatedUnpaidOrderAsWaitingForBuyerPayment() throws Exception {
        CapturingGateway gateway = new CapturingGateway(objectMapper.readTree("""
                {
                  "result": {
                    "order_status": "PLACE_ORDER_SUCCESS",
                    "pay_timeout_second": "86400",
                    "logistics_status": "NO_LOGISTICS"
                  },
                  "request_id": "req-pending-payment"
                }
                """));
        AliExpressDropshippingAdapter adapter = new AliExpressDropshippingAdapter(gateway);

        var status = adapter.getOrderStatus("ae-order-pending-payment");

        assertThat(gateway.method).isEqualTo("aliexpress.trade.ds.order.get");
        assertThat(status.status()).isEqualTo("WAIT_BUYER_PAY");
    }

    @Test
    void resolvesFinishedOrderWithCanceledChildReasonAsCancelled() throws Exception {
        CapturingGateway gateway = new CapturingGateway(objectMapper.readTree("""
                {
                  "result": {
                    "order_status": "FINISH",
                    "child_order_list": [
                      {
                        "end_reason": "CANCELED",
                        "end_reason_desc": "You have cancelled this order."
                      }
                    ],
                    "logistics_status": "NO_LOGISTICS"
                  },
                  "request_id": "req-cancelled"
                }
                """));
        AliExpressDropshippingAdapter adapter = new AliExpressDropshippingAdapter(gateway);

        var status = adapter.getOrderStatus("ae-order-cancelled");

        assertThat(gateway.method).isEqualTo("aliexpress.trade.ds.order.get");
        assertThat(status.status()).isEqualTo("CANCELLED");
    }

    @Test
    void suppliesPersistedDestinationWhenActualOrderResponseHasNoCountry() throws Exception {
        for (String country : List.of("PL", "DE")) {
            CapturingGateway gateway = new CapturingGateway(List.of(
                    objectMapper.readTree("""
                    {"result": {
                      "order_status": "WAIT_BUYER_ACCEPT_GOODS",
                      "logistics_info_list": [{"logistics_no": "LP-HISTORICAL-FIXTURE", "logistics_service": "CAINIAO_STANDARD"}]
                    }}
                    """),
                    objectMapper.readTree("{\"result\":{\"logistics_status\":\"IN_TRANSIT\"}}")
            ));
            ShipmentTracking result = new AliExpressDropshippingAdapter(gateway).getTracking("saved-order", country);
            assertThat(gateway.calls).hasSize(2);
            assertThat(gateway.calls.get(1).businessParams)
                    .containsExactlyInAnyOrderEntriesOf(Map.of(
                            "logistics_no", "LP-HISTORICAL-FIXTURE",
                            "origin", "ESCROW",
                            "out_ref", "saved-order",
                            "service_name", "CAINIAO_STANDARD",
                            "to_area", country
                    ));
            assertThat(result.statusDescription()).isEqualTo("IN_TRANSIT");
        }
    }

    @Test
    void rejectsMissingCountryBeforeSubmittingIncompleteTrackingRequest() throws Exception {
        CapturingGateway gateway = new CapturingGateway(List.of(objectMapper.readTree("""
                {"result":{"logistics_no":"LP-HISTORICAL-FIXTURE","logistics_service_name":"CAINIAO_STANDARD"}}
                """)));
        assertThatThrownBy(() -> new AliExpressDropshippingAdapter(gateway).getTracking("saved-order"))
                .isInstanceOf(AliExpressApiException.class)
                .hasMessageContaining("destination country is missing");
        assertThat(gateway.calls).hasSize(1);
        assertThat(gateway.calls.getFirst().method).isEqualTo(AliExpressDropshippingMethods.ORDER_DETAILS);
    }

    @Test
    void rejectsInvalidPersistedCountryWithoutCallingProvider() {
        for (String country : List.of("", "XX", "POL", "PL&other=DE")) {
            CapturingGateway gateway = new CapturingGateway(List.of());
            assertThatThrownBy(() -> new AliExpressDropshippingAdapter(gateway).getTracking("saved-order", country))
                    .isInstanceOf(AliExpressApiException.class)
                    .hasMessageContaining("valid ISO-3166");
            assertThat(gateway.calls).isEmpty();
        }
    }

    @Test
    void readsTrackingNumberFromOrderDetailsResponse() throws Exception {
        CapturingGateway gateway = new CapturingGateway(List.of(
                objectMapper.readTree("""
                {
                  "aliexpress_trade_ds_order_get_response": {
                    "result": {
                      "order_status": "WAIT_SELLER_SEND_GOODS",
                      "logistics_no": "LP123456789CN",
                      "logistics_service_name": "AliExpress Standard Shipping",
                      "country": "PL"
                    }
                  }
                }
                """),
                objectMapper.readTree("""
                {
                  "aliexpress_logistics_ds_trackinginfo_query_response": {
                    "result": {
                      "tracking_number": "LP123456789CN",
                      "logistics_status": "ACCEPTED_BY_CARRIER"
                    }
                  }
                }
                """)
        ));
        AliExpressDropshippingAdapter adapter = new AliExpressDropshippingAdapter(gateway);

        ShipmentTracking tracking = adapter.getTracking("ae-order-1");

        assertThat(gateway.calls).extracting(call -> call.method)
                .containsExactly(
                        "aliexpress.trade.ds.order.get",
                        "aliexpress.logistics.ds.trackinginfo.query"
                );
        Map<String, Object> trackingPayload = gateway.calls.get(1).businessParams;
        assertThat(trackingPayload).containsEntry("logistics_no", "LP123456789CN");
        assertThat(trackingPayload).containsEntry("origin", "ESCROW");
        assertThat(trackingPayload).containsEntry("out_ref", "ae-order-1");
        assertThat(trackingPayload).containsEntry("service_name", "AliExpress Standard Shipping");
        assertThat(trackingPayload).containsEntry("to_area", "PL");
        assertThat(tracking.aliExpressOrderId()).isEqualTo("ae-order-1");
        assertThat(tracking.trackingNumber()).isEqualTo("LP123456789CN");
        assertThat(tracking.statusDescription()).isEqualTo("ACCEPTED_BY_CARRIER");
    }

    @Test
    void readsLatestDescriptionFromActualTrackingEventsRegardlessOfListOrder() throws Exception {
        JsonNode trackingResponse = objectMapper.readTree("""
                {
                  "result_success": true,
                  "details": [
                    {"event_desc": "Order received successfully", "event_date": "2026-09-28 23:49:40"},
                    {"event_desc": "Import customs clearance complete", "event_date": "2026-10-01 04:36:14"},
                    {"event_desc": "Arrived at customs", "event_date": "2026-10-01 04:20:03"},
                    {"event_desc": "Undated event"},
                    {"event_desc": "", "event_date": "2026-10-02 00:00:00"}
                  ]
                }
                """);
        for (JsonNode response : List.of(trackingResponse,
                objectMapper.createObjectNode().set("aliexpress_logistics_ds_trackinginfo_query_response", trackingResponse))) {
            CapturingGateway gateway = new CapturingGateway(List.of(
                    objectMapper.readTree("""
                    {"result":{"logistics_info_list":[{"logistics_no":"LP-TRACKING-FIXTURE","logistics_service":"CAINIAO_FULFILLMENT_STD"}]}}
                    """),
                    response
            ));
            ShipmentTracking tracking = new AliExpressDropshippingAdapter(gateway).getTracking("saved-order", "PL");
            assertThat(tracking.trackingNumber()).isEqualTo("LP-TRACKING-FIXTURE");
            assertThat(tracking.statusDescription()).isEqualTo("Import customs clearance complete");
            assertThat(objectMapper.readTree(tracking.rawResponse())).isEqualTo(response);
        }
    }

    @Test
    void doesNotTreatRejectedTrackingResponseAsSuccessfulSync() throws Exception {
        CapturingGateway gateway = new CapturingGateway(List.of(
                objectMapper.readTree("""
                {"result":{"logistics_no":"LP-TRACKING-FIXTURE","logistics_service":"CAINIAO_FULFILLMENT_STD"}}
                """),
                objectMapper.readTree("""
                {"result_success":false,"error_desc":"Tracking unavailable"}
                """)
        ));
        assertThatThrownBy(() -> new AliExpressDropshippingAdapter(gateway).getTracking("saved-order", "PL"))
                .isInstanceOf(AliExpressApiException.class)
                .hasMessageContaining("Tracking unavailable");
    }

    @Test
    void sendsShipToCountryWhenValidatingProductSource() throws Exception {
        CapturingGateway gateway = new CapturingGateway(objectMapper.readTree("""
                {
                  "aliexpress_ds_product_get_response": {
                    "result": {
                      "product_id": "1005000000000001",
                      "sku_id": "12000000000000001"
                    }
                  }
                }
                """));
        AliExpressDropshippingAdapter adapter = new AliExpressDropshippingAdapter(gateway);

        adapter.validateProductSource(
                new AliExpressProductId("1005000000000001"),
                new AliExpressSkuId("12000000000000001")
        );

        assertThat(gateway.method).isEqualTo("aliexpress.ds.product.get");
        assertThat(gateway.businessParams)
                .containsEntry("product_id", "1005000000000001")
                .containsEntry("ship_to_country", "PL");
    }

    @Test
    void readsOurDropshipperPriceNotTheRetailOne() throws Exception {
        // `offer_sale_price` to cena, którą płacimy my; `sku_price` to cena
        // detaliczna z karty produktu — u realnego produktu ponad dwa razy
        // wyższa. Pomylenie ich zawyżyłoby próg opłacalności o ponad 100%.
        CapturingGateway gateway = new CapturingGateway(objectMapper.readTree("""
                {
                  "result": {
                    "ae_item_sku_info_dtos": [
                      {
                        "sku_id": "12000000000000021",
                        "sku_attr": "14:200661158#Green Suit",
                        "offer_sale_price": "32.69",
                        "offer_bulk_sale_price": "31.00",
                        "sku_price": "72.64",
                        "currency_code": "PLN",
                        "sku_available_stock": 12
                      },
                      {
                        "sku_id": "12000000000000022",
                        "sku_attr": "14:200661159#Blue Suit",
                        "sku_price": "80.00",
                        "currency_code": "PLN",
                        "sku_available_stock": 4
                      }
                    ]
                  }
                }
                """));
        AliExpressDropshippingAdapter adapter = new AliExpressDropshippingAdapter(gateway);

        var variants = adapter.getProductVariants(new AliExpressProductId("1005000000000004"));

        assertThat(variants).hasSize(2);
        assertThat(variants.getFirst().offerSalePrice()).isEqualByComparingTo("32.69");
        assertThat(variants.getFirst().currency()).isEqualTo("PLN");
        assertThat(variants.getFirst().stock()).isEqualTo(12);
        // Bez ceny dropshipperskiej wolimy przeszacować własny koszt ceną
        // detaliczną niż zostawić go pustym i sprzedać poniżej kosztu.
        assertThat(variants.get(1).offerSalePrice()).isEqualByComparingTo("80.00");
    }

    @Test
    void parsesProductVariantsFromAliExpressProductDetails() throws Exception {
        CapturingGateway gateway = new CapturingGateway(objectMapper.readTree("""
                {
                  "aliexpress_ds_product_get_response": {
                    "result": {
                      "product_id": "1005000000000001",
                      "skuImagesMap": {
                        "12000000000000001": [
                          "https://ae-pic-a1.aliexpress-media.com/kf/S0000000000000000000000000000demoL.jpg"
                        ]
                      },
                      "skuPaths": [
                        {
                          "skuId": 12000000000000001,
                          "skuIdStr": "12000000000000001",
                          "skuAttr": "14:200002130#Black 1Pcs",
                          "skuStock": 3,
                          "salable": true
                        }
                      ]
                    }
                  }
                }
                """));
        AliExpressDropshippingAdapter adapter = new AliExpressDropshippingAdapter(gateway);

        var variants = adapter.getProductVariants(new AliExpressProductId("1005000000000001"));

        assertThat(gateway.method).isEqualTo("aliexpress.ds.product.get");
        assertThat(gateway.businessParams)
                .containsEntry("product_id", "1005000000000001")
                .containsEntry("ship_to_country", "PL");
        assertThat(variants).singleElement().satisfies(variant -> {
            assertThat(variant.skuId()).isEqualTo("12000000000000001");
            assertThat(variant.skuAttr()).isEqualTo("14:200002130");
            assertThat(variant.label()).isEqualTo("Black 1Pcs");
            assertThat(variant.stock()).isEqualTo(3);
            assertThat(variant.saleable()).isTrue();
            assertThat(variant.imageUrl()).contains("S0000000000000000000000000000demoL.jpg");
        });
    }

    @Test
    void fetchesShippingOptionsForProductAndCountry() throws Exception {
        CapturingGateway gateway = new CapturingGateway(objectMapper.readTree("""
                {
                  "aliexpress_logistics_buyer_freight_calculate_response": {
                    "result": {
                      "success": true,
                      "aeop_freight_calculate_result_for_buyer_d_t_o_list": {
                        "aeop_freight_calculate_result_for_buyer_dto": [
                          {
                            "error_code": 0,
                            "estimated_delivery_time": "5-8day",
                            "freight": {
                              "amount": "1.0",
                              "currency_code": "USD"
                            },
                            "service_name": "CAINIAO_STANDARD"
                          }
                        ]
                      }
                    }
                  }
                }
                """));
        AliExpressDropshippingAdapter adapter = new AliExpressDropshippingAdapter(gateway);

        gateway.responses.add(gateway.responses.peekFirst());
        var options = adapter.getShippingOptions(
                new AliExpressProductId("1005000000000001"), new AliExpressSkuId("12000000000000001"), 2, "PL");

        assertThat(gateway.method).isEqualTo("aliexpress.logistics.buyer.freight.calculate");
        Map<String, Object> payload =
                (Map<String, Object>) gateway.businessParams.get("param_aeop_freight_calculate_for_buyer_d_t_o");
        assertThat(payload)
                .containsEntry("country_code", "PL")
                .containsEntry("product_id", "1005000000000001")
                .containsEntry("sku_id", "12000000000000001")
                .containsEntry("product_num", 2)
                .containsEntry("send_goods_country_code", "CN");
        adapter.getShippingOptions(new AliExpressProductId("1005000000000001"),
                new AliExpressSkuId("12000000000000001"), 2, "PL", "ES");
        assertThat((Map<String,Object>) gateway.businessParams.get("param_aeop_freight_calculate_for_buyer_d_t_o"))
                .containsEntry("send_goods_country_code", "ES").containsEntry("country_code", "PL");
        assertThat(options).singleElement().satisfies(option -> {
            assertThat(option.serviceName()).isEqualTo("CAINIAO_STANDARD");
            assertThat(option.estimatedDeliveryTime()).isEqualTo("5-8day");
            assertThat(option.freightAmount()).isEqualByComparingTo("1.0");
            assertThat(option.freightCurrency()).isEqualTo("USD");
        });
    }

    @Test
    void readsDeliveryDaysFromDsFreightQuery() throws Exception {
        // Kształt odpowiedzi według dokumentacji DS (pełny, nieuproszczony JSON).
        CapturingGateway gateway = new CapturingGateway(objectMapper.readTree("""
                {
                  "aliexpress_ds_freight_query_response": {
                    "result": {
                      "success": true,
                      "code": 200,
                      "delivery_options": {
                        "delivery_option_d_t_o": [
                          {
                            "code": "CAINIAO_FULFILLMENT_STD",
                            "company": "AliExpress Selection Standard",
                            "min_delivery_days": 5,
                            "max_delivery_days": 7,
                            "delivery_date_desc": "Nov 04",
                            "shipping_fee_cent": "0",
                            "shipping_fee_format": "Free",
                            "shipping_fee_currency": "USD",
                            "free_shipping": true,
                            "ship_from_country": "CN"
                          }
                        ]
                      }
                    }
                  }
                }
                """));
        AliExpressDropshippingAdapter adapter = new AliExpressDropshippingAdapter(gateway);

        var options = adapter.getDeliveryOptions(
                new AliExpressProductId("1005000000000007"), new AliExpressSkuId("12000000000000041"), 1, "PL");

        assertThat(gateway.method).isEqualTo("aliexpress.ds.freight.query");
        assertThat((Map<String, Object>) gateway.businessParams.get("queryDeliveryReq"))
                .containsEntry("productId", "1005000000000007")
                .containsEntry("selectedSkuId", "12000000000000041")
                .containsEntry("shipToCountry", "PL")
                .containsEntry("quantity", 1);
        assertThat(options).singleElement().satisfies(option -> {
            assertThat(option.code()).isEqualTo("CAINIAO_FULFILLMENT_STD");
            assertThat(option.minDeliveryDays()).isEqualTo(5);
            assertThat(option.maxDeliveryDays()).isEqualTo(7);
            assertThat(option.freeShipping()).isTrue();
            assertThat(option.shipFromCountry()).isEqualTo("CN");
        });
    }

    @Test
    void readsLiveDsFreightQueryAnswerForChoiceOffer() throws Exception {
        // Odpowiedź API dla oferty Choice (lampka na ścianę): freight.calculate dawał samo „90”.
        CapturingGateway gateway = new CapturingGateway(objectMapper.readTree("""
                {"aliexpress_ds_freight_query_response":{"result":{"msg":"Call succeeds","code":200,"success":true,
                  "delivery_options":{"delivery_option_d_t_o":[{"code":"CAINIAO_FULFILLMENT_STD_PRE_SG","shipping_fee_currency":"USD",
                  "free_shipping":false,"mayHavePFS":true,"guaranteed_delivery_days":"60","max_delivery_days":20,"tracking":true,
                  "shipping_fee_format":"US $0.99","free_shipping_threshold":"US $10.00","delivery_date_desc":"Nov 12 - 17",
                  "company":"AliExpress Selection Standard Fast for Special Goods\\n","ship_from_country":"CN","min_delivery_days":15,
                  "available_stock":"30","shipping_fee_cent":"0.99"}]}},"request_id":"2151000000000000000000001"}}
                """));
        AliExpressDropshippingAdapter adapter = new AliExpressDropshippingAdapter(gateway);

        var options = adapter.getDeliveryOptions(
                new AliExpressProductId("1005000000000002"), new AliExpressSkuId("12000000000000011"), 1, "PL");

        assertThat(options).singleElement().satisfies(option -> {
            assertThat(option.code()).isEqualTo("CAINIAO_FULFILLMENT_STD_PRE_SG");
            assertThat(option.company()).isEqualTo("AliExpress Selection Standard Fast for Special Goods");
            assertThat(option.minDeliveryDays()).isEqualTo(15);
            assertThat(option.maxDeliveryDays()).isEqualTo(20);
            assertThat(option.deliveryDateDesc()).isEqualTo("Nov 12 - 17");
            assertThat(option.shippingFeeCent()).isEqualTo("0.99");
            assertThat(option.shippingFeeCurrency()).isEqualTo("USD");
            assertThat(option.freeShipping()).isFalse();
        });
    }

    @Test
    void explainsWhyAliExpressRefusedToQuoteShipping() throws Exception {
        // AliExpress odmawia wyceny poprawnym HTTP 200 z `success:false`, a powód
        // podaje w `error_desc`. Dopóki nie czytaliśmy tego pola, w logach
        // zostawał sam requestId i awaria była nie do zdiagnozowania.
        CapturingGateway gateway = new CapturingGateway(objectMapper.readTree("""
                {
                  "result": {
                    "error_desc": "skuId is need",
                    "success": false
                  },
                  "request_id": "2141000000000000000000001"
                }
                """));
        AliExpressDropshippingAdapter adapter = new AliExpressDropshippingAdapter(gateway);

        assertThatThrownBy(() -> adapter.getShippingOptions(
                new AliExpressProductId("1005000000000001"), new AliExpressSkuId("12000000000000001"), 1, "PL"))
                .isInstanceOf(AliExpressApiException.class)
                .hasMessageContaining("skuId is need")
                .hasMessageContaining("2141000000000000000000001");
    }

    @Test
    void fetchesShippingOptionsWhenAliExpressReturnsListDirectlyUnderDtoList() throws Exception {
        CapturingGateway gateway = new CapturingGateway(objectMapper.readTree("""
                {
                  "result": {
                    "success": true,
                    "aeop_freight_calculate_result_for_buyer_d_t_o_list": [
                      {
                        "service_name": "CAINIAO_STANDARD",
                        "estimated_delivery_time": "9-14day",
                        "freight": {
                          "amount": 13.31,
                          "cent": 1331,
                          "currency_code": "CNY"
                        },
                        "error_code": 0,
                        "tracking_available": "true"
                      },
                      {
                        "service_name": "CAINIAO_PREMIUM",
                        "estimated_delivery_time": "7-11day",
                        "freight": {
                          "amount": 240.80,
                          "cent": 24080,
                          "currency_code": "CNY"
                        },
                        "error_code": 0,
                        "tracking_available": "true"
                      }
                    ]
                  },
                  "request_id": "2102000000000000000000001"
                }
                """));
        AliExpressDropshippingAdapter adapter = new AliExpressDropshippingAdapter(gateway);

        var options = adapter.getShippingOptions(
                new AliExpressProductId("1005000000000001"), new AliExpressSkuId("12000000000000001"), 1, "PL");

        assertThat(options).extracting(AliExpressShippingOption::serviceName)
                .containsExactly("CAINIAO_STANDARD", "CAINIAO_PREMIUM");
        assertThat(options.getFirst().freightAmount()).isEqualByComparingTo("13.31");
        assertThat(options.getFirst().freightCurrency()).isEqualTo("CNY");
    }

    private AliExpressOrderRequest orderRequest() {
        return orderRequest("100500123", "14:200300456");
    }

    private AliExpressOrderRequest orderRequest(String productId, String skuId) {
        return new AliExpressOrderRequest(
                "store-order-1",
                new CustomerShippingAddress(
                        "Jan Kowalski",
                        "+48123123123",
                        "jan@example.com",
                        "PL",
                        "Pomorskie",
                        "Gdańsk",
                        "Polna 5",
                        "",
                        "80-827"
                ),
                List.of(new AliExpressOrderItem(
                        new AliExpressProductId(productId),
                        new AliExpressSkuId(skuId),
                        2,
                        "AliExpress Standard Shipping"
                ))
        );
    }

    private List<JsonNode> placeOrderResponses(JsonNode placeOrderResponse) throws Exception {
        return List.of(addressTreeResponse(), placeOrderResponse);
    }

    private JsonNode addressTreeResponse() throws Exception {
        return objectMapper.readTree("""
                {
                  "aliexpress_ds_address_get_response": {
                    "result": {
                      "data": {
                        "country": "PL",
                        "type": "COUNTRY",
                        "children": "[{\\"id\\":\\"222\\",\\"name\\":\\"Pomorskie\\",\\"children\\":[{\\"id\\":\\"333\\",\\"name\\":\\"Gdansk\\"}]}]"
                      }
                    }
                  }
                }
                """);
    }

    /**
     * Drzewo adresowe w kształcie, w jakim AliExpress naprawdę je zwraca dla
     * Polski: same `name`, `type`, `hasChildren`, `children`. Żadnych
     * identyfikatorów — sprawdzone na produkcyjnym kluczu.
     */
    private JsonNode realAddressTreeResponse() throws Exception {
        return objectMapper.readTree("""
                {
                  "result": {
                    "ret": true,
                    "data": {
                      "country": "PL",
                      "children": "[{\\"hasChildren\\":true,\\"name\\":\\"Pomorskie\\",\\"type\\":\\"PROVINCE\\",\\"children\\":[{\\"hasChildren\\":false,\\"name\\":\\"Gdansk\\",\\"type\\":\\"CITY\\"}]}]"
                    }
                  }
                }
                """);
    }

    private JsonNode emptyAddressNodesResponse() throws Exception {
        return objectMapper.readTree("""
                {
                  "aliexpress_ds_address_get_response": {
                    "result": {
                      "data": {
                        "country": "PL",
                        "type": "COUNTRY",
                        "children": "[]"
                      }
                    }
                  }
                }
                """);
    }

    private JsonNode addressTreeWithoutRequestedRegionResponse() throws Exception {
        return objectMapper.readTree("""
                {
                  "aliexpress_ds_address_get_response": {
                    "result": {
                      "data": {
                        "country": "PL",
                        "type": "COUNTRY",
                        "children": "[{\\"id\\":\\"111\\",\\"name\\":\\"Mazowieckie\\",\\"children\\":[{\\"id\\":\\"444\\",\\"name\\":\\"Warszawa\\"}]}]"
                      }
                    }
                  }
                }
                """);
    }

    private static class CapturingGateway implements AliExpressGateway {

        private final Deque<JsonNode> responses;
        private final List<Call> calls = new ArrayList<>();
        private String method;
        private Map<String, Object> businessParams;

        private CapturingGateway(JsonNode response) {
            this(List.of(response));
        }

        private CapturingGateway(List<JsonNode> responses) {
            this.responses = new ArrayDeque<>(responses);
        }

        @Override
        public JsonNode execute(String method, Map<String, ?> businessParams) {
            this.method = method;
            this.businessParams = Map.copyOf(businessParams);
            this.calls.add(new Call(method, this.businessParams));
            return responses.removeFirst();
        }
    }

    private record Call(String method, Map<String, Object> businessParams) {
    }
}
