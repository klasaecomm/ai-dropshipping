package dev.aidropshipping.aliexpressexchange.domain.model;

public record AliExpressOAuthToken(
        String accessToken,
        String refreshToken,
        long expiresIn,
        long refreshExpiresIn,
        String account,
        String accountPlatform,
        String sellerId,
        String userId,
        String rawResponse
) {
}
