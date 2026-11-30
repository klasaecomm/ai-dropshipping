package dev.aidropshipping.metaadsexchange.meta.application;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAssetType;

import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.attribute.PosixFilePermissions;
import java.security.MessageDigest;
import java.time.Duration;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CompletionStage;
import java.util.concurrent.Flow;

/** Reads exact library render versions from the panel's own database/storage boundary.
 * This client never uploads to Meta and never accepts arbitrary download URLs. */
@Component
public class CreativeLibrarySourceClient {
    private static final long MAX_BYTES = 256L * 1024 * 1024;
    private final URI endpoint;
    private final String key;
    private final ObjectMapper mapper;
    private final HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(5))
            .followRedirects(HttpClient.Redirect.NEVER).build();

    public CreativeLibrarySourceClient(@Value("${app.creative-source.url:}") String endpoint,
            @Value("${app.quality-source.url:}") String qualityEndpoint,
            @Value("${app.quality-source.key:}") String rootKey, ObjectMapper mapper) {
        String configured = endpoint == null ? "" : endpoint.trim();
        if (configured.isEmpty() && qualityEndpoint != null && !qualityEndpoint.isBlank())
            configured = URI.create(qualityEndpoint.trim()).resolve("meta-creative-source").toString();
        this.endpoint = configured.isEmpty() ? null : URI.create(configured);
        this.key = rootKey != null && rootKey.trim().length() >= 32 ? derivedKey(rootKey.trim()) : "";
        this.mapper = mapper;
    }

    public Descriptor describe(Selection selection) {
        try {
            HttpResponse<byte[]> response = http.send(request(selection, "describe", null),
                    _ -> new BoundedSubscriber<>(HttpResponse.BodySubscribers.ofByteArray(), 16 * 1024));
            requireSuccess(response.statusCode());
            JsonNode json = mapper.readTree(response.body());
            if (json == null || !json.isObject() || !json.path("version").isInt() || json.path("version").intValue() != 1
                    || !selection.productId().toString().equals(text(json, "productId"))
                    || !selection.creativeId().toString().equals(text(json, "creativeId")))
                throw invalidResponse();
            String checksum = text(json, "checksum"), mime = text(json, "mimeType"), filename = text(json, "originalFilename");
            JsonNode size = json.path("sizeBytes");
            if (!checksum.matches("[a-f0-9]{64}") || !size.isIntegralNumber() || !size.canConvertToLong()
                    || size.longValue() <= 0 || size.longValue() > MAX_BYTES) throw invalidResponse();
            MetaAssetType type;
            try { type = MetaAssetType.valueOf(text(json, "type")); }
            catch (IllegalArgumentException _) { throw invalidResponse(); }
            String extension = Map.of("image/png", "png", "image/jpeg", "jpg", "image/gif", "gif", "image/webp", "webp",
                    "video/mp4", "mp4", "video/quicktime", "mov", "video/webm", "webm").get(mime);
            if (extension == null || !filename.equals(selection.creativeId() + "." + extension)
                    || (type == MetaAssetType.IMAGE) != mime.startsWith("image/")
                    || (type == MetaAssetType.IMAGE && size.longValue() > 30L * 1024 * 1024)) throw invalidResponse();
            return new Descriptor(selection, checksum, size.longValue(), mime, type, filename);
        } catch (InterruptedException exception) {
            Thread.currentThread().interrupt();
            throw new IllegalStateException("Przerwano odczyt kreacji z biblioteki.");
        } catch (IOException exception) {
            throw new IllegalStateException("Nie udało się odczytać kompletnej wersji kreacji z biblioteki.");
        }
    }

    /** The returned private temporary file belongs to the caller until close(). */
    public Download download(Descriptor descriptor) {
        Path folder = null, file = null;
        try {
            folder = Files.createTempDirectory("meta-library-", PosixFilePermissions.asFileAttribute(PosixFilePermissions.fromString("rwx------")));
            file = Files.createFile(folder.resolve("content"), PosixFilePermissions.asFileAttribute(PosixFilePermissions.fromString("rw-------")));
            Path destination = file;
            var response = http.send(request(descriptor.selection(), "content", descriptor.checksum()),
                    info -> new BoundedSubscriber<>(HttpResponse.BodySubscribers.ofFile(destination),
                            info.statusCode() == 200 ? descriptor.sizeBytes() : 16 * 1024));
            requireSuccess(response.statusCode());
            if (!response.headers().firstValue("x-creative-sha256").orElse("").equals(descriptor.checksum())
                    || !response.headers().firstValue("content-type").orElse("").equals(descriptor.mimeType())
                    || Files.size(file) != descriptor.sizeBytes() || !sha256(file).equals(descriptor.checksum()))
                throw invalidResponse();
            Download download = new Download(file, folder);
            file = null; folder = null;
            return download;
        } catch (InterruptedException exception) {
            Thread.currentThread().interrupt();
            throw new IllegalStateException("Przerwano pobieranie pliku kreacji.");
        } catch (IOException exception) {
            throw new IllegalStateException("Nie udało się pobrać kompletnego pliku kreacji.");
        } finally {
            remove(file); remove(folder);
        }
    }

    private HttpRequest request(Selection selection, String action, String checksum) throws IOException {
        if (endpoint == null || key.isEmpty() || !List.of("http", "https").contains(endpoint.getScheme())
                || endpoint.getHost() == null || endpoint.getUserInfo() != null || endpoint.getQuery() != null || endpoint.getFragment() != null)
            throw new IllegalStateException("Połączenie z biblioteką kreacji nie jest skonfigurowane.");
        if (selection == null || selection.productId() == null || selection.creativeId() == null
                || selection.renderUrl() == null || selection.renderUrl().isBlank() || selection.renderUrl().length() > 4096)
            throw new IllegalArgumentException("Wybierz gotową wersję kreacji z biblioteki produktu.");
        var body = new java.util.LinkedHashMap<String, Object>();
        body.put("version", 1); body.put("action", action); body.put("productId", selection.productId());
        body.put("creativeId", selection.creativeId()); body.put("expectedRenderUrl", selection.renderUrl());
        if (checksum != null) body.put("checksum", checksum);
        return HttpRequest.newBuilder(endpoint).timeout(Duration.ofSeconds(120))
                .header("Content-Type", "application/json").header("x-creative-source-key", key)
                .POST(HttpRequest.BodyPublishers.ofString(mapper.writeValueAsString(body))).build();
    }

    static String derivedKey(String rootKey) {
        try {
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(rootKey.getBytes(StandardCharsets.UTF_8), "HmacSHA256"));
            return HexFormat.of().formatHex(mac.doFinal("meta-creative-source:v1".getBytes(StandardCharsets.UTF_8)));
        } catch (Exception exception) { throw new IllegalStateException("Cannot derive creative source credential"); }
    }
    private static String text(JsonNode json, String field) {
        JsonNode value = json.get(field);
        if (value == null || !value.isTextual() || value.textValue().isBlank()) throw invalidResponse();
        return value.textValue();
    }
    private static IllegalStateException invalidResponse() {
        return new IllegalStateException("Biblioteka nie potwierdziła oczekiwanej wersji pliku kreacji.");
    }
    private static void requireSuccess(int status) {
        if (status == 200) return;
        throw new IllegalStateException(switch (status) {
            case 404 -> "Brakuje kreacji lub jej pliku w wybranym produkcie.";
            case 409 -> "Kreacja zmieniła się lub nie jest gotowa. Wybierz aktualną wersję w bibliotece.";
            case 413 -> "Plik kreacji przekracza obsługiwany rozmiar.";
            case 422 -> "Plik kreacji nie ma obsługiwanego formatu lub lokalizacji.";
            default -> "Biblioteka kreacji jest niedostępna. Ponów sprawdzenie później.";
        });
    }
    private static String sha256(Path file) throws IOException {
        try {
            var digest = MessageDigest.getInstance("SHA-256");
            try (var in = Files.newInputStream(file)) {
                byte[] b = new byte[8192]; int count;
                while ((count = in.read(b)) != -1) digest.update(b, 0, count);
            }
            return HexFormat.of().formatHex(digest.digest());
        } catch (java.security.NoSuchAlgorithmException exception) { throw new IllegalStateException(exception); }
    }
    private static void remove(Path path) {
        if (path == null) return;
        try { Files.deleteIfExists(path); } catch (IOException _) { org.slf4j.LoggerFactory.getLogger(CreativeLibrarySourceClient.class).warn("Could not remove temporary creative file"); }
    }
    static final class BoundedSubscriber<T> implements HttpResponse.BodySubscriber<T> {
        private final HttpResponse.BodySubscriber<T> delegate;
        private final long maximum;
        private Flow.Subscription subscription;
        private long bytes;
        private boolean stopped;
        BoundedSubscriber(HttpResponse.BodySubscriber<T> delegate, long maximum) { this.delegate = delegate; this.maximum = maximum; }
        @Override public CompletionStage<T> getBody() { return delegate.getBody(); }
        @Override public void onSubscribe(Flow.Subscription subscription) { this.subscription = subscription; delegate.onSubscribe(subscription); }
        @Override public void onNext(List<ByteBuffer> items) {
            if (stopped) return;
            for (ByteBuffer item : items) {
                bytes += item.remaining();
                if (bytes > maximum) {
                    stopped = true; subscription.cancel(); delegate.onError(new IOException("Creative source response exceeds bound")); return;
                }
            }
            delegate.onNext(items);
        }
        @Override public void onError(Throwable throwable) { if (!stopped) { stopped = true; delegate.onError(throwable); } }
        @Override public void onComplete() { if (!stopped) { stopped = true; delegate.onComplete(); } }
    }
    public record Selection(UUID productId, UUID creativeId, String renderUrl) {}
    public record Descriptor(Selection selection, String checksum, long sizeBytes, String mimeType, MetaAssetType type, String originalFilename) {}
    public record Download(Path path, Path folder) implements AutoCloseable {
        @Override public void close() { remove(path); remove(folder); }
    }
}
