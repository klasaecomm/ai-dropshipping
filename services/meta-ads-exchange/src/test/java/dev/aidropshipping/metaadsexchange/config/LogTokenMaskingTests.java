package dev.aidropshipping.metaadsexchange.config;

import ch.qos.logback.classic.Logger;
import ch.qos.logback.classic.LoggerContext;
import ch.qos.logback.classic.PatternLayout;
import ch.qos.logback.classic.spi.LoggingEvent;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.config.YamlPropertiesFactoryBean;
import org.springframework.boot.logging.logback.WhitespaceThrowableProxyConverter;
import org.springframework.core.io.ClassPathResource;

import java.io.IOException;
import java.util.HashMap;

import static org.assertj.core.api.Assertions.assertThat;

/** Logged exceptions never carry the Meta token from Graph URLs (the SDK puts access_token in the URL). */
class LogTokenMaskingTests {
    @Test void exceptionConversionWordMasksTokenOnceWithoutDuplicatingTheStackTrace() {
        var yaml = new YamlPropertiesFactoryBean();
        yaml.setResources(new ClassPathResource("application.yaml"));
        String word = yaml.getObject().getProperty("logging.exception-conversion-word");
        assertThat(word).isNotBlank();

        var context = new LoggerContext();
        var layout = new PatternLayout();
        layout.setContext(context);
        var rules = new HashMap<String, String>();
        rules.put("wEx", WhitespaceThrowableProxyConverter.class.getName());
        context.putObject(ch.qos.logback.core.CoreConstants.PATTERN_RULE_REGISTRY, rules);
        layout.setPattern("%m%n" + word);
        layout.start();

        Logger logger = context.getLogger("test");
        var failure = new RuntimeException("Meta full launch failed",
                new IOException("Server returned HTTP response code: 400 for URL: https://graph.facebook.com/v25.0/1/adsets?limit=100&access_token=EAAsecretTOKEN123&appsecret_proof=abc123def&fields=id"));
        String out = layout.doLayout(new LoggingEvent("x", logger, ch.qos.logback.classic.Level.WARN, "Meta full launch failed requestId=1", failure, null));

        assertThat(out).doesNotContain("EAAsecretTOKEN123").doesNotContain("abc123def");
        assertThat(out).contains("access_token=***").contains("appsecret_proof=***").contains("&fields=id");
        assertThat(out.split("Server returned HTTP response code", -1)).hasSize(2);
    }
}
