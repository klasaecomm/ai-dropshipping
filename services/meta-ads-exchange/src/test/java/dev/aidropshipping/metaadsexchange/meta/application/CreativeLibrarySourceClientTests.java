package dev.aidropshipping.metaadsexchange.meta.application;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.sun.net.httpserver.HttpServer;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.security.MessageDigest;
import java.util.HexFormat;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;
import static org.assertj.core.api.Assertions.*;

class CreativeLibrarySourceClientTests {
    private static final String ROOT = "root-service-test-key-at-least-32-characters";
    private static final String DERIVED = "dfe20963dd79a63ec45b3660d021b5090fa3c52f75917590906a2f68bdb07d80";
    private static final ObjectMapper JSON = new ObjectMapper();
    private final CreativeLibrarySourceClient.Selection selection = new CreativeLibrarySourceClient.Selection(
            UUID.fromString("10000000-0000-4000-8000-000000000001"), UUID.fromString("20000000-0000-4000-8000-000000000001"),
            "https://panel.example/pliki/creatives/render.png");
    private final byte[] image = new byte[]{1,2,3,4};
    private HttpServer server;
    private CreativeLibrarySourceClient client;
    private final AtomicReference<String> action = new AtomicReference<>();
    private final AtomicInteger requests = new AtomicInteger();
    private int status;
    private byte[] body;
    private String digest;
    private String responseHash;
    private String responseType;

    @BeforeEach void setup() throws Exception {
        digest = HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(image));
        responseHash = digest; responseType = "image/png"; status = 200;
        body = JSON.writeValueAsBytes(descriptor());
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/functions/v1/meta-creative-source", exchange -> {
            try {
                requests.incrementAndGet();
                assertThat(exchange.getRequestHeaders().getFirst("x-creative-source-key")).isEqualTo(DERIVED);
                assertThat(exchange.getRequestHeaders().getFirst("x-quality-source-key")).isNull();
                var input = JSON.readTree(exchange.getRequestBody().readAllBytes());
                assertThat(input.path("productId").asText()).isEqualTo(selection.productId().toString());
                assertThat(input.path("creativeId").asText()).isEqualTo(selection.creativeId().toString());
                assertThat(input.path("expectedRenderUrl").asText()).isEqualTo(selection.renderUrl());
                action.set(input.path("action").asText());
                if (action.get().equals("content")) assertThat(input.path("checksum").asText()).isEqualTo(digest);
                exchange.getResponseHeaders().set("content-type", responseType);
                exchange.getResponseHeaders().set("x-creative-sha256", responseHash);
                exchange.getResponseHeaders().set("location", "/unexpected-redirect");
                exchange.sendResponseHeaders(status, body.length);
                exchange.getResponseBody().write(body);
            } finally { exchange.close(); }
        });
        server.start();
        String base = "http://127.0.0.1:" + server.getAddress().getPort();
        client = new CreativeLibrarySourceClient("", base + "/functions/v1/meta-quality-source", ROOT, JSON);
    }
    @AfterEach void stop() { if (server != null) server.stop(0); }
    private Map<String,Object> descriptor() {
        return new java.util.LinkedHashMap<>(Map.of("version", 1, "productId", selection.productId().toString(),
                "creativeId", selection.creativeId().toString(), "checksum", digest, "sizeBytes", image.length,
                "mimeType", "image/png", "type", "IMAGE", "originalFilename", selection.creativeId() + ".png"));
    }
    @Test void sharesExplicitCredentialContractWithNode() {
        assertThat(CreativeLibrarySourceClient.derivedKey(ROOT)).isEqualTo(DERIVED);
    }
    @Test void readsExactSelectionThenDownloadsAndCleansPrivateFile() throws Exception {
        var d = client.describe(selection);
        assertThat(d.selection()).isEqualTo(selection);
        assertThat(action.get()).isEqualTo("describe");
        assertThat(d.sizeBytes()).isEqualTo(image.length);
        body = image;
        var downloaded = client.download(d);
        try (downloaded) {
            assertThat(Files.readAllBytes(downloaded.path())).isEqualTo(image);
            assertThat(Files.getPosixFilePermissions(downloaded.path())).containsExactlyInAnyOrder(
                    java.nio.file.attribute.PosixFilePermission.OWNER_READ, java.nio.file.attribute.PosixFilePermission.OWNER_WRITE);
        }
        assertThat(downloaded.path()).doesNotExist(); assertThat(downloaded.folder()).doesNotExist();
        assertThat(action.get()).isEqualTo("content");
    }
    @ParameterizedTest @ValueSource(ints={301,401,404,409,413,422,500,503})
    void errorsAreExplicitAndNeverForwardServerBody(int code) {
        status = code; body = "password=secret".getBytes(StandardCharsets.UTF_8);
        assertThatThrownBy(() -> client.describe(selection)).isInstanceOf(IllegalStateException.class).hasMessageNotContaining("secret");
        assertThat(requests.get()).isEqualTo(1);
    }
    @ParameterizedTest @ValueSource(strings={"productId","creativeId","checksum","sizeBytes","mimeType","type","version","originalFilename"})
    void rejectsIncompleteOrForeignDescriptors(String field) throws Exception {
        var input = descriptor(); input.remove(field); body = JSON.writeValueAsBytes(input);
        assertThatThrownBy(() -> client.describe(selection)).isInstanceOf(IllegalStateException.class);
    }
    @Test void rejectsWrongScopeOversizedFractionalAndWrongTypeDescriptors() throws Exception {
        for (var change : java.util.List.of(Map.entry("productId", (Object)UUID.randomUUID().toString()), Map.entry("sizeBytes", 1.5),
                Map.entry("sizeBytes", 300_000_000), Map.entry("mimeType", "video/mp4"), Map.entry("originalFilename", "../image.png"))) {
            var input = descriptor(); input.put(change.getKey(), change.getValue()); body = JSON.writeValueAsBytes(input);
            assertThatThrownBy(() -> client.describe(selection)).isInstanceOf(IllegalStateException.class);
        }
    }
    @Test void boundsMetadataBeforeBuffering() {
        body = new byte[20_000];
        assertThatThrownBy(() -> client.describe(selection)).isInstanceOf(IllegalStateException.class);
    }
    @Test void verifiesActualContentNotJustHeaders() {
        var d = client.describe(selection);
        body = new byte[]{5,6,7,8};
        assertThatThrownBy(() -> client.download(d)).isInstanceOf(IllegalStateException.class);
        body = new byte[]{1,2,3};
        assertThatThrownBy(() -> client.download(d)).isInstanceOf(IllegalStateException.class);
        body = new byte[10_000];
        assertThatThrownBy(() -> client.download(d)).isInstanceOf(IllegalStateException.class);
    }
    @Test void rejectsWrongContentHeaders() {
        var d = client.describe(selection); body = image;
        responseHash = "a".repeat(64);
        assertThatThrownBy(() -> client.download(d)).isInstanceOf(IllegalStateException.class);
        responseHash = digest; responseType = "text/html";
        assertThatThrownBy(() -> client.download(d)).isInstanceOf(IllegalStateException.class);
    }
    @Test void noConfiguredCredentialMeansNoRequest() {
        var c = new CreativeLibrarySourceClient("http://127.0.0.1:" + server.getAddress().getPort(), "", "short", JSON);
        assertThatThrownBy(() -> c.describe(selection)).isInstanceOf(IllegalStateException.class);
        assertThat(requests.get()).isZero();
    }
}
