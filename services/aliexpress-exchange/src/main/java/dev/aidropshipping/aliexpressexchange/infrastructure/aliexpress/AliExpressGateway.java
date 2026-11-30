package dev.aidropshipping.aliexpressexchange.infrastructure.aliexpress;

import com.fasterxml.jackson.databind.JsonNode;
import java.util.Map;

interface AliExpressGateway {

    JsonNode execute(String method, Map<String, ?> businessParams);

    default JsonNode imageSearch(byte[] imageBytes, int productCount, String shipTo) {
        throw new UnsupportedOperationException("Image search is not implemented by this gateway");
    }

    default JsonNode imageSearch(byte[] imageBytes, int productCount, String shipTo, String sort) {
        return imageSearch(imageBytes, productCount, shipTo);
    }

    /** aliexpress.ds.text.search; its success code is "00", which the generic execute() treats as a rejection. */
    default JsonNode textSearch(Map<String, String> params) {
        return execute(AliExpressTextSearchService.METHOD, params);
    }
}
