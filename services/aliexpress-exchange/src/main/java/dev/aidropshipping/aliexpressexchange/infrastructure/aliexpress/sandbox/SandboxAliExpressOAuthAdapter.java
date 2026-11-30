package dev.aidropshipping.aliexpressexchange.infrastructure.aliexpress.sandbox;

import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Component;
import dev.aidropshipping.aliexpressexchange.domain.model.AliExpressOAuthToken;
import dev.aidropshipping.aliexpressexchange.domain.port.AliExpressOAuthPort;

@Component
@Profile("sandbox")
class SandboxAliExpressOAuthAdapter implements AliExpressOAuthPort {

    @Override
    public AliExpressOAuthToken exchangeAuthorizationCode(String code) {
        return new AliExpressOAuthToken(
                "sandbox-access-token-" + code,
                "sandbox-refresh-token-" + code,
                604800,
                2592000,
                "sandbox@example.com",
                "seller_center",
                "sandbox-seller",
                "sandbox-user",
                "{}"
        );
    }

    @Override
    public AliExpressOAuthToken refreshAccessToken(String refreshToken) {
        return new AliExpressOAuthToken(
                "sandbox-refreshed-access-token",
                "sandbox-refreshed-refresh-token",
                604800,
                2592000,
                "sandbox@example.com",
                "seller_center",
                "sandbox-seller",
                "sandbox-user",
                "{}"
        );
    }
}
