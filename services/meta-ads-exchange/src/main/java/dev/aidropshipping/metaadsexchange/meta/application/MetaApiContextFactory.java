package dev.aidropshipping.metaadsexchange.meta.application;

import com.facebook.ads.sdk.APIContext;
import com.facebook.ads.sdk.AdAccount;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Component;
import dev.aidropshipping.metaadsexchange.config.meta.MetaBusinessSdkProperties;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAccountEntity;

@Component
@RequiredArgsConstructor
public class MetaApiContextFactory {

    private final MetaBusinessSdkProperties properties;
    private final MetaTokenEncryptionService encryptionService;

    public APIContext apiContextFor(MetaAccountEntity account) {
        APIContext context = new APIContext(
                properties.endpointBase(),
                properties.videoEndpointBase(),
                properties.apiVersion(),
                encryptionService.decrypt(account.getEncryptedAccessToken()),
                appSecretForApiContext(),
                properties.appId(),
                properties.crashReportEnabled()
        );
        if (properties.debug()) {
            context.enableDebug(true);
        }
        return context;
    }

    public AdAccount adAccountFor(MetaAccountEntity account) {
        return new AdAccount(account.getMetaAccountId(), apiContextFor(account));
    }

    private String appSecretForApiContext() {
        if (!properties.appSecretProofEnabled() || properties.appSecret() == null || properties.appSecret().isBlank()) {
            return null;
        }
        return properties.appSecret();
    }
}
