package dev.aidropshipping.metaadsexchange.config.alerts;

import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.context.annotation.Configuration;

@Configuration
@EnableConfigurationProperties(AppAlertsProperties.class)
class AppAlertsConfiguration {
}
