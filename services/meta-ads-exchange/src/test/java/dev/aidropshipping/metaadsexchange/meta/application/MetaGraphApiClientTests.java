package dev.aidropshipping.metaadsexchange.meta.application;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import org.junit.jupiter.api.Test;
import dev.aidropshipping.metaadsexchange.config.meta.MetaGraphApiProperties;

import java.io.IOException;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Duration;
import java.util.Map;
import java.util.concurrent.atomic.AtomicReference;

import static org.assertj.core.api.Assertions.assertThat;

class MetaGraphApiClientTests {

    @Test
    void sendsAccessTokenInAuthorizationHeaderInsteadOfQueryString() throws Exception {
        AtomicReference<String> authorization = new AtomicReference<>();
        AtomicReference<String> query = new AtomicReference<>();
        HttpServer server = HttpServer.create(new InetSocketAddress(0), 0);
        server.createContext("/pixel-1/events", exchange -> {
            authorization.set(exchange.getRequestHeaders().getFirst("Authorization"));
            query.set(exchange.getRequestURI().getRawQuery());
            respond(exchange, "{\"events_received\":1}");
        });
        server.start();
        try {
            String baseUrl = "http://localhost:" + server.getAddress().getPort();
            MetaGraphApiClient client = new MetaGraphApiClient(
                    new MetaGraphApiProperties(baseUrl, "verify-token"),
                    new ObjectMapper(),
                    rateLimiter()
            );

            String response = client.post("/pixel-1/events", "access-token", Map.of("data", java.util.List.of()));

            assertThat(response).contains("events_received");
            assertThat(authorization.get()).isEqualTo("Bearer access-token");
            assertThat(query.get()).isNull();
        } finally {
            server.stop(0);
        }
    }

    @Test
    void sendsGetQueryParamsWithAuthorizationHeader() throws Exception {
        AtomicReference<String> authorization = new AtomicReference<>();
        AtomicReference<String> query = new AtomicReference<>();
        HttpServer server = HttpServer.create(new InetSocketAddress(0), 0);
        server.createContext("/audience-1", exchange -> {
            authorization.set(exchange.getRequestHeaders().getFirst("Authorization"));
            query.set(exchange.getRequestURI().getRawQuery());
            respond(exchange, "{\"id\":\"audience-1\"}");
        });
        server.start();
        try {
            String baseUrl = "http://localhost:" + server.getAddress().getPort();
            MetaGraphApiClient client = new MetaGraphApiClient(
                    new MetaGraphApiProperties(baseUrl, "verify-token"),
                    new ObjectMapper(),
                    rateLimiter()
            );

            String response = client.get("/audience-1", "access-token", Map.of("fields", "id,name"));

            assertThat(response).contains("audience-1");
            assertThat(authorization.get()).isEqualTo("Bearer access-token");
            assertThat(query.get()).isEqualTo("fields=id,name");
        } finally {
            server.stop(0);
        }
    }

    @Test
    void sendsDeleteWithAuthorizationHeader() throws Exception {
        AtomicReference<String> authorization = new AtomicReference<>();
        AtomicReference<String> method = new AtomicReference<>();
        HttpServer server = HttpServer.create(new InetSocketAddress(0), 0);
        server.createContext("/audience-1", exchange -> {
            authorization.set(exchange.getRequestHeaders().getFirst("Authorization"));
            method.set(exchange.getRequestMethod());
            respond(exchange, "{\"success\":true}");
        });
        server.start();
        try {
            String baseUrl = "http://localhost:" + server.getAddress().getPort();
            MetaGraphApiClient client = new MetaGraphApiClient(
                    new MetaGraphApiProperties(baseUrl, "verify-token"),
                    new ObjectMapper(),
                    rateLimiter()
            );

            String response = client.delete("/audience-1", "access-token");

            assertThat(response).contains("success");
            assertThat(method.get()).isEqualTo("DELETE");
            assertThat(authorization.get()).isEqualTo("Bearer access-token");
        } finally {
            server.stop(0);
        }
    }

    private static void respond(HttpExchange exchange, String body) throws IOException {
        byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
        exchange.getResponseHeaders().set("Content-Type", "application/json");
        exchange.sendResponseHeaders(200, bytes.length);
        exchange.getResponseBody().write(bytes);
        exchange.close();
    }

    private static MetaApiRateLimiter rateLimiter() {
        return new MetaApiRateLimiter(
                false,
                30,
                10,
                Duration.ofMinutes(30),
                Clock.systemUTC(),
                new SimpleMeterRegistry()
        );
    }
}
