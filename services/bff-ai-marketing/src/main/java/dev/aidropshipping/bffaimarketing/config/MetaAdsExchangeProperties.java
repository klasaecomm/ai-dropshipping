package dev.aidropshipping.bffaimarketing.config;

import org.springframework.boot.context.properties.ConfigurationProperties;

@ConfigurationProperties(prefix = "app.meta-ads-exchange")
public record MetaAdsExchangeProperties(String baseUrl, String serviceToken) {
}
