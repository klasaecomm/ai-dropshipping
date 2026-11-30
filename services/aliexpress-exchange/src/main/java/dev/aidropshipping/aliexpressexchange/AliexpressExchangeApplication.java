package dev.aidropshipping.aliexpressexchange;

import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.scheduling.annotation.EnableScheduling;

@EnableScheduling
@SpringBootApplication
public class AliexpressExchangeApplication {

    public static void main(String[] args) {
        SpringApplication.run(AliexpressExchangeApplication.class, args);
    }

}
