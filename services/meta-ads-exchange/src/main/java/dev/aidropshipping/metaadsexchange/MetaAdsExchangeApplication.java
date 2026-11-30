package dev.aidropshipping.metaadsexchange;

import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.scheduling.annotation.EnableScheduling;

@SpringBootApplication
@EnableScheduling
public class MetaAdsExchangeApplication {

    public static void main(String[] args) {
        SpringApplication.run(MetaAdsExchangeApplication.class, args);
    }

}
