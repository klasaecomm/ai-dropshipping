package dev.aidropshipping.bffaimarketing.config;

import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.client.SimpleClientHttpRequestFactory;
import org.springframework.http.client.ClientHttpRequestInterceptor;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.web.client.RestClient;
import org.slf4j.MDC;

@Configuration
@EnableConfigurationProperties({
        MetaAdsExchangeProperties.class,
        AliExpressExchangeProperties.class,
        AliExpressOrderCacheProperties.class,
        AddressCacheProperties.class,
        StripeWebhookProperties.class,
        ProductCatalogProperties.class
})
class RestClientConfiguration {

    @Bean
    RestClient.Builder restClientBuilder() {
        return RestClient.builder();
    }

    @Bean
    RestClient metaAdsExchangeRestClient(RestClient.Builder builder, MetaAdsExchangeProperties properties) {
        return builder.baseUrl(properties.baseUrl()).build();
    }

    @Bean
    RestClient supabaseAuthRestClient(RestClient.Builder builder, AppSecurityProperties properties) {
        String baseUrl = properties.supabaseAuth().url();
        return builder.baseUrl(baseUrl == null || baseUrl.isBlank() ? "http://localhost" : baseUrl).build();
    }

    @Bean
    RestClient aliExpressExchangeRestClient(RestClient.Builder builder, AliExpressExchangeProperties properties) {
        SimpleClientHttpRequestFactory requestFactory = new SimpleClientHttpRequestFactory();
        requestFactory.setConnectTimeout(properties.connectTimeout());
        requestFactory.setReadTimeout(properties.readTimeout());
        return builder.clone()
                .baseUrl(properties.baseUrl())
                .requestFactory(requestFactory)
                .requestInterceptor(correlationInterceptor())
                .build();
    }

    ClientHttpRequestInterceptor correlationInterceptor() {
        return (request, body, execution) -> {
            String correlationId = MDC.get(RequestCorrelationFilter.MDC_KEY);
            if (correlationId != null && !correlationId.isBlank()) {
                request.getHeaders().set(RequestCorrelationFilter.HEADER, correlationId);
            }
            return execution.execute(request, body);
        };
    }

    @Bean
    RestClient addressCacheRestClient(RestClient.Builder builder, AddressCacheProperties properties) {
        return builder.baseUrl(properties.baseUrl()).build();
    }

    @Bean
    RestClient osmAddressRestClient(
            RestClient.Builder builder,
            @Value("${ADDRESS_FALLBACK_BASE_URL:https://nominatim.openstreetmap.org}") String baseUrl) {
        SimpleClientHttpRequestFactory requestFactory = new SimpleClientHttpRequestFactory();
        requestFactory.setConnectTimeout(java.time.Duration.ofSeconds(3));
        requestFactory.setReadTimeout(java.time.Duration.ofSeconds(5));
        return builder.clone()
                .baseUrl(baseUrl)
                .defaultHeader("User-Agent", "ai-dropshipping-bff/1.0")
                .defaultHeader("Accept-Language", "pl")
                .requestFactory(requestFactory)
                .build();
    }
}
