package dev.aidropshipping.aliexpressexchange.domain.port;

import dev.aidropshipping.aliexpressexchange.domain.model.AliExpressOAuthToken;

public interface AliExpressOAuthPort {

    AliExpressOAuthToken exchangeAuthorizationCode(String code);

    AliExpressOAuthToken refreshAccessToken(String refreshToken);
}
