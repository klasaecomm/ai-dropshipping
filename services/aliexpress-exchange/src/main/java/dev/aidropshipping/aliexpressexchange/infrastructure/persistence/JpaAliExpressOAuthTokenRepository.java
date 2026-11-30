package dev.aidropshipping.aliexpressexchange.infrastructure.persistence;

import org.springframework.data.jpa.repository.JpaRepository;

public interface JpaAliExpressOAuthTokenRepository extends JpaRepository<AliExpressOAuthTokenEntity, String> {
}
