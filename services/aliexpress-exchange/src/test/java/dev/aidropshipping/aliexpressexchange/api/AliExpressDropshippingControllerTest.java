package dev.aidropshipping.aliexpressexchange.api;

import static org.hamcrest.Matchers.startsWith;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;

@SpringBootTest(properties = {
        "spring.datasource.url=jdbc:h2:mem:aliexpress_exchange_controller_test;MODE=PostgreSQL;DATABASE_TO_LOWER=TRUE;DEFAULT_NULL_ORDERING=HIGH",
        "app.security.service-token=test-service-token",
        "aliexpress.api.app-key=500001"
})
@AutoConfigureMockMvc
@ActiveProfiles("sandbox")
class AliExpressDropshippingControllerTest {

    private static final String AUTHORIZATION = "Bearer test-service-token";

    @Autowired
    private MockMvc mockMvc;

    @Test
    void mapsProductPlacesOrderAndReadsTrackingThroughSandboxProfile() throws Exception {
        mockMvc.perform(post("/api/aliexpress/product-mappings")
                        .header(HttpHeaders.AUTHORIZATION, AUTHORIZATION)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "localProductId": "shop-product-1",
                                  "aliExpressProductId": "100500123",
                                  "aliExpressSkuId": "200300456"
                                }
                                """))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.localProductId").value("shop-product-1"))
                .andExpect(jsonPath("$.aliExpressProductId").value("100500123"))
                .andExpect(jsonPath("$.aliExpressSkuId").value("200300456"));

        String orderId = mockMvc.perform(post("/api/aliexpress/orders")
                        .header(HttpHeaders.AUTHORIZATION, AUTHORIZATION)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "externalOrderId": "STORE-sandbox-controller-1",
                                  "shippingAddress": {
                                    "fullName": "Jan Kowalski",
                                    "phoneNumber": "+48123123123",
                                    "email": "jan@example.com",
                                    "countryIsoCode": "PL",
                                    "province": "Mazowieckie",
                                    "city": "Warszawa",
                                    "addressLine1": "Prosta 1",
                                    "zipCode": "00-001"
                                  },
                                  "lines": [
                                    {
                                      "localProductId": "shop-product-1",
                                      "quantity": 2
                                    }
                                  ],
                                  "logisticsServiceName": "AliExpress Standard Shipping"
                                }
                                """))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.aliExpressOrderId", startsWith("SANDBOX-AE-")))
                .andExpect(jsonPath("$.rawResponse").doesNotExist())
                .andReturn()
                .getResponse()
                .getContentAsString()
                .replaceAll(".*\\\"aliExpressOrderId\\\":\\\"([^\\\"]+)\\\".*", "$1");

        mockMvc.perform(get("/api/aliexpress/orders/{orderId}/status", orderId)
                        .header(HttpHeaders.AUTHORIZATION, AUTHORIZATION))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("WAIT_SELLER_SEND_GOODS"));

        mockMvc.perform(get("/api/aliexpress/orders/{orderId}/tracking", orderId)
                        .header(HttpHeaders.AUTHORIZATION, AUTHORIZATION))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.trackingNumber", startsWith("LP-SANDBOX")))
                .andExpect(jsonPath("$.statusDescription").value("ACCEPTED_BY_CARRIER"));
        mockMvc.perform(get("/api/aliexpress/orders/{orderId}/tracking", orderId)
                        .param("countryIsoCode", "PL")
                        .header(HttpHeaders.AUTHORIZATION, AUTHORIZATION))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.statusDescription").value("ACCEPTED_BY_CARRIER"));
    }

    @Test
    void rejectsMalformedTrackingDestinationQuery() throws Exception {
        mockMvc.perform(get("/api/aliexpress/orders/unused-order/tracking")
                        .param("countryIsoCode", "PL&country=DE")
                        .header(HttpHeaders.AUTHORIZATION, AUTHORIZATION))
                .andExpect(status().isBadRequest());
    }

    @Test
    void savesProductSourcingStrategyWithPrimaryAndBackupSources() throws Exception {
        mockMvc.perform(put("/api/aliexpress/product-sourcing/{localProductId}", "shop-product-sourcing-1")
                        .header(HttpHeaders.AUTHORIZATION, AUTHORIZATION)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "sources": [
                                    {
                                      "type": "PRIMARY",
                                      "priority": 1,
                                      "aliExpressProductId": "100500123",
                                      "aliExpressSkuId": "200300456",
                                      "logisticsServiceName": "AliExpress Standard Shipping",
                                      "enabled": true,
                                      "notes": "Default supplier"
                                    },
                                    {
                                      "type": "BACKUP",
                                      "priority": 2,
                                      "aliExpressProductId": "100500999",
                                      "aliExpressSkuId": "200300999",
                                      "enabled": true,
                                      "notes": "Fallback supplier"
                                    }
                                  ]
                                }
                                """))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.localProductId").value("shop-product-sourcing-1"))
                .andExpect(jsonPath("$.sources[0].type").value("PRIMARY"))
                .andExpect(jsonPath("$.sources[0].sourceId").isNumber())
                .andExpect(jsonPath("$.sources[1].type").value("BACKUP"));

        mockMvc.perform(get("/api/aliexpress/product-sourcing/{localProductId}", "shop-product-sourcing-1")
                        .header(HttpHeaders.AUTHORIZATION, AUTHORIZATION))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.sources.length()").value(2))
                .andExpect(jsonPath("$.sources[0].aliExpressProductId").value("100500123"))
                .andExpect(jsonPath("$.sources[1].aliExpressProductId").value("100500999"));
    }

    @Test
    void refreshesShippingOptionsAndStoresDefaultLogisticsService() throws Exception {
        String sourceResponse = mockMvc.perform(post("/api/aliexpress/product-sourcing/{localProductId}/sources", "shop-product-shipping-1")
                        .header(HttpHeaders.AUTHORIZATION, AUTHORIZATION)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "type": "PRIMARY",
                                  "priority": 1,
                                  "aliExpressProductId": "100500123",
                                  "aliExpressSkuId": "200300456",
                                  "enabled": true
                                }
                                """))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.sourceId").isNumber())
                .andExpect(jsonPath("$.logisticsServiceName").doesNotExist())
                .andReturn()
                .getResponse()
                .getContentAsString();
        String sourceId = sourceResponse.replaceAll(".*\\\"sourceId\\\":([0-9]+).*", "$1");

        mockMvc.perform(post("/api/aliexpress/product-sourcing/{localProductId}/sources/{sourceId}/shipping-options",
                                "shop-product-shipping-1", sourceId)
                        .header(HttpHeaders.AUTHORIZATION, AUTHORIZATION)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "countryIsoCode": "PL",
                                  "quantity": 1
                                }
                                """))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.sourceId").value(Integer.parseInt(sourceId)))
                .andExpect(jsonPath("$.countryIsoCode").value("PL"))
                .andExpect(jsonPath("$.quantity").value(1))
                .andExpect(jsonPath("$.options[0].serviceName").value("CAINIAO_STANDARD"))
                .andExpect(jsonPath("$.options[0].freightCurrency").value("USD"));

        mockMvc.perform(get("/api/aliexpress/product-sourcing/{localProductId}", "shop-product-shipping-1")
                        .header(HttpHeaders.AUTHORIZATION, AUTHORIZATION))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.sources[0].logisticsServiceName").value("CAINIAO_STANDARD"));

        mockMvc.perform(get("/api/aliexpress/product-sourcing/{localProductId}/sources/{sourceId}/shipping-options",
                                "shop-product-shipping-1", sourceId)
                        .header(HttpHeaders.AUTHORIZATION, AUTHORIZATION)
                        .param("countryIsoCode", "PL")
                        .param("quantity", "1"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.options[0].serviceName").value("CAINIAO_STANDARD"));
    }

    @Test
    void validatesAliExpressProductSourceBeforeBffAddsAuction() throws Exception {
        mockMvc.perform(post("/api/aliexpress/product-sources/validate")
                        .header(HttpHeaders.AUTHORIZATION, AUTHORIZATION)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "aliExpressProductId": "100500123",
                                  "aliExpressSkuId": "200300456"
                                }
                                """))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("VALID"));

        mockMvc.perform(post("/api/aliexpress/product-sources/validate")
                        .header(HttpHeaders.AUTHORIZATION, AUTHORIZATION)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "aliExpressProductId": "100500123",
                                  "aliExpressSkuId": "0000"
                                }
                                """))
                .andExpect(status().isUnprocessableEntity())
                .andExpect(jsonPath("$.status").value("INVALID_ALIEXPRESS_SOURCE"))
                .andExpect(jsonPath("$.field").value("aliExpressSkuId"));
    }

    @Test
    void quotesSkuPriceAvailabilityAndShippingForCustomerCountry() throws Exception {
        mockMvc.perform(get("/api/aliexpress/products/{aliExpressProductId}/variants/{skuId}/market-quote", "1005000000000001", "12000000000000001")
                        .header(HttpHeaders.AUTHORIZATION, AUTHORIZATION)
                        .param("countryIsoCode", "DE")
                        .param("quantity", "1"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.countryIsoCode").value("DE"))
                .andExpect(jsonPath("$.skuFound").value(true))
                .andExpect(jsonPath("$.offerSalePrice").value(12.34))
                .andExpect(jsonPath("$.shippingOptions[0].serviceName").value("CAINIAO_STANDARD"))
                .andExpect(jsonPath("$.shippingError").doesNotExist());
    }

    @Test
    void returnsAliExpressProductVariants() throws Exception {
        mockMvc.perform(get("/api/aliexpress/products/{aliExpressProductId}/variants", "1005000000000001")
                        .header(HttpHeaders.AUTHORIZATION, AUTHORIZATION))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.aliExpressProductId").value("1005000000000001"))
                .andExpect(jsonPath("$.variants[0].skuId").value("12000000000000001"))
                .andExpect(jsonPath("$.variants[0].skuAttr").value("14:200002130"))
                .andExpect(jsonPath("$.variants[0].label").value("Black 1Pcs"));
    }

    @Test
    void returnsAliExpressAddressDictionary() throws Exception {
        mockMvc.perform(get("/api/aliexpress/addresses/provinces")
                        .header(HttpHeaders.AUTHORIZATION, AUTHORIZATION)
                        .param("countryIsoCode", "PL"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.countryIsoCode").value("PL"))
                .andExpect(jsonPath("$.nodes[0].id").value("222"))
                .andExpect(jsonPath("$.nodes[0].name").value("Pomorskie"));

        mockMvc.perform(get("/api/aliexpress/addresses/cities")
                        .header(HttpHeaders.AUTHORIZATION, AUTHORIZATION)
                        .param("countryIsoCode", "PL")
                        .param("provinceId", "222"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.countryIsoCode").value("PL"))
                .andExpect(jsonPath("$.provinceId").value("222"))
                .andExpect(jsonPath("$.nodes[0].id").value("333"))
                .andExpect(jsonPath("$.nodes[0].name").value("Gdansk"));
    }

    @Test
    void rejectsInvalidOrderPayloadWithJakartaValidationErrors() throws Exception {
        mockMvc.perform(post("/api/aliexpress/orders")
                        .header(HttpHeaders.AUTHORIZATION, AUTHORIZATION)
                        .header("X-Correlation-ID", "checkout_12345678")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {
                                  "shippingAddress": {
                                    "fullName": "Jan Kowalski",
                                    "phoneNumber": "abc",
                                    "email": "not-an-email",
                                    "countryIsoCode": "pl",
                                    "city": "",
                                    "addressLine1": "Prosta 1",
                                    "zipCode": "00-001"
                                  },
                                  "lines": [
                                    {
                                      "localProductId": "shop-product-1",
                                      "quantity": 0
                                    }
                                  ]
                                }
                                """))
                .andExpect(status().isBadRequest())
                .andExpect(header().string("X-Correlation-ID", "checkout_12345678"))
                .andExpect(jsonPath("$.status").value("INVALID_REQUEST"))
                .andExpect(jsonPath("$.message").value("Request validation failed"))
                .andExpect(jsonPath("$.correlationId").value("checkout_12345678"))
                .andExpect(jsonPath("$.fields").isArray());
    }

    @Test
    void rejectsApiRequestsWithoutServiceBearerToken() throws Exception {
        mockMvc.perform(get("/api/aliexpress/product-sourcing"))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.status").value("UNAUTHORIZED"));
    }

    @Test
    void requiresAuthorizationToStartOauth() throws Exception {
        mockMvc.perform(get("/api/aliexpress/oauth/authorize"))
                .andExpect(status().isUnauthorized());
        mockMvc.perform(get("/api/aliexpress/oauth/authorize").header(HttpHeaders.AUTHORIZATION,AUTHORIZATION))
                .andExpect(status().isOk()).andExpect(header().string(HttpHeaders.CACHE_CONTROL,"no-store"))
                .andExpect(jsonPath("$.authorizationUrl",startsWith("https://api-sg.aliexpress.com/oauth/authorize?")))
                .andExpect(jsonPath("$.expiresIn").value(600));
    }

    @Test
    void callbackRequiresAnIssuedStateAndNeverExposesTokens() throws Exception {
        mockMvc.perform(get("/api/aliexpress/oauth/callback").param("code","ali-code-1").param("state","ai-dropshipping"))
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.status").value("INVALID_OAUTH_STATE"));
        String response = mockMvc.perform(get("/api/aliexpress/oauth/authorize").header(HttpHeaders.AUTHORIZATION,AUTHORIZATION))
                .andReturn().getResponse().getContentAsString();
        String url = new com.fasterxml.jackson.databind.ObjectMapper().readTree(response).get("authorizationUrl").asText();
        String state = url.substring(url.indexOf("&state=")+7);
        mockMvc.perform(get("/api/aliexpress/oauth/callback").param("code","ali-code-1").param("state",state))
                .andExpect(status().isOk()).andExpect(jsonPath("$.status").value("ACCOUNT_CONNECTED"))
                .andExpect(jsonPath("$.accessToken").doesNotExist()).andExpect(jsonPath("$.refreshToken").doesNotExist())
                .andExpect(jsonPath("$.code").doesNotExist()).andExpect(jsonPath("$.vaultCommand").doesNotExist());
        mockMvc.perform(get("/api/aliexpress/oauth/callback").param("code","different-code").param("state",state))
                .andExpect(status().isBadRequest());
    }
}
