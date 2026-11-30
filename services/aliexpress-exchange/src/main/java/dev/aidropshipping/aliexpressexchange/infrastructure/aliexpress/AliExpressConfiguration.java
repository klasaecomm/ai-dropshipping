package dev.aidropshipping.aliexpressexchange.infrastructure.aliexpress;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.global.iop.util.IopLogger;
import io.github.bucket4j.Bandwidth;
import io.github.bucket4j.Bucket;
import java.time.Clock;
import org.springframework.boot.autoconfigure.condition.ConditionalOnMissingBean;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.web.client.RestClient;

@Configuration
@EnableConfigurationProperties({
        AliExpressApiProperties.class,
        AliExpressRateLimitProperties.class,
        AliExpressOrderCreateProperties.class
})
class AliExpressConfiguration {

    @Bean
    @ConditionalOnMissingBean(ObjectMapper.class)
    ObjectMapper objectMapper() {
        return new ObjectMapper();
    }

    @Bean
    @ConditionalOnMissingBean(RestClient.Builder.class)
    RestClient.Builder restClientBuilder() {
        return RestClient.builder();
    }

    @Bean
    @ConditionalOnMissingBean(Clock.class)
    Clock clock() {
        return Clock.systemUTC();
    }

    @Bean
    AliExpressGateway aliExpressGateway(
            AliExpressApiProperties properties,
            AliExpressRateLimitProperties rateLimitProperties,
            ObjectMapper objectMapper,
            AliExpressAccessTokenProvider accessTokenProvider
    ) {
        IopLogger.setNeedEnableLogger(false);
        AliExpressGateway gateway = new AliExpressApiClient(properties, objectMapper, accessTokenProvider);
        if (!rateLimitProperties.isEnabled()) {
            return gateway;
        }
        return new RateLimitedAliExpressGateway(
                gateway,
                rateLimitBucket(rateLimitProperties),
                rateLimitProperties.maxWait()
        );
    }

    private Bucket rateLimitBucket(AliExpressRateLimitProperties properties) {
        return Bucket.builder()
                .addLimit(Bandwidth.builder()
                        .capacity(properties.capacity())
                        .refillGreedy(properties.refillTokens(), properties.refillPeriod())
                        .build())
                .build();
    }
}
