package dev.aidropshipping.metaadsexchange.config.meta;

import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.context.annotation.Configuration;

@Configuration
@EnableConfigurationProperties({MetaBusinessSdkProperties.class, MetaGraphApiProperties.class})
class MetaBusinessSdkPropertiesConfiguration {
}
