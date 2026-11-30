package dev.aidropshipping.metaadsexchange.automation.application;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.SerializationFeature;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;
import java.io.IOException;
import java.math.BigDecimal;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.util.*;

/** Reads the panel's own ledger. No caller-supplied money is accepted as verified evidence. */
@Component
public class QualityFinanceSourceClient {
    private final String endpoint;
    private final String key;
    private final ObjectMapper mapper;
    private final HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(5))
            .followRedirects(HttpClient.Redirect.NEVER).build();

    public QualityFinanceSourceClient(@Value("${app.quality-source.url:}") String endpoint,
            @Value("${app.quality-source.key:}") String key, ObjectMapper mapper) {
        this.endpoint = endpoint == null ? "" : endpoint.trim();
        this.key = key == null ? "" : key.trim();
        this.mapper = mapper;
    }

    public Report read(Request input) {
        if (endpoint.isBlank() || key.length() < 32)
            throw new IllegalStateException("Quality finance source is not configured");
        try {
            HttpRequest request = HttpRequest.newBuilder(URI.create(endpoint)).timeout(Duration.ofSeconds(30))
                    .header("Content-Type", "application/json").header("x-quality-source-key", key)
                    .POST(HttpRequest.BodyPublishers.ofString(mapper.writer()
                            .without(SerializationFeature.WRITE_DATES_AS_TIMESTAMPS).writeValueAsString(input))).build();
            // BodyHandlers.ofByteArray completes under the request timeout, unlike a streaming body handler.
            var response = http.send(request, HttpResponse.BodyHandlers.ofByteArray());
            if (response.statusCode() != 200 || response.body().length > 16 * 1024 * 1024)
                throw new IllegalStateException("Quality finance source did not return a complete report");
            return parse(mapper.readTree(response.body()), input, Instant.now());
        } catch (InterruptedException exception) {
            Thread.currentThread().interrupt();
            throw new IllegalStateException("Quality finance read was interrupted");
        } catch (IOException exception) {
            // Never forward provider bodies, connection credentials or request headers.
            throw new IllegalStateException("Quality finance source is unavailable");
        }
    }

    static Report parse(JsonNode json, Request input, Instant now) {
        if (number(json, "version") != 1 || !input.accountId().toString().equals(text(json, "accountId"))
                || !input.currency().equals(text(json, "currency")) || !input.timezone().equals(text(json, "timezone")))
            throw new IllegalArgumentException("Quality finance report does not match its requested account");
        Instant asOf = Instant.parse(text(json, "asOf"));
        if (asOf.isBefore(now.minusSeconds(900)) || asOf.isAfter(now.plusSeconds(30)))
            throw new IllegalArgumentException("Quality finance report is not fresh");
        var rows = json.get("rows");
        if (rows == null || !rows.isArray()) throw new IllegalArgumentException("Quality finance report has no rows");
        Set<RowKey> expected = new HashSet<>();
        for (Scope scope : input.scopes())
            for (LocalDate day = input.from(); !day.isAfter(input.to()); day = day.plusDays(1))
                expected.add(new RowKey(scope, day));
        List<Row> result = new ArrayList<>();
        for (JsonNode node : rows) {
            var scope = new Scope(text(node, "campaignId"), nullableText(node, "adsetId"), nullableText(node, "adId"));
            var day = LocalDate.parse(text(node, "snapshotDate"));
            if (!expected.remove(new RowKey(scope, day)))
                throw new IllegalArgumentException("Quality finance report contains a duplicate or foreign scope");
            var row = new Row(scope, day, number(node,"storeCount"), number(node,"purchases"),
                    minor(node,"gross",false), minor(node,"refunded",false), minor(node,"pendingRefund",false),
                    minor(node,"disputed",false), minor(node,"settlementNet",true),
                    number(node,"refundedOrders"), number(node,"disputedOrders"), number(node,"incompletePayments"),
                    number(node,"foreignPayments"), number(node,"unattributedOrders"), number(node,"unvalidatedOrders"), number(node,"pendingEvents"));
            if (row.paymentsComplete() && (row.refundedOrders() > row.purchases() || row.disputedOrders() > row.purchases()
                    || row.refunded().compareTo(row.gross()) > 0))
                throw new IllegalArgumentException("Quality finance adjustments exceed the confirmed payment scope");
            result.add(row);
        }
        if (!expected.isEmpty()) throw new IllegalArgumentException("Quality finance report is missing days or scopes");
        return new Report(asOf, List.copyOf(result));
    }

    private static String text(JsonNode node, String field) {
        JsonNode value = node.get(field);
        if (value == null || !value.isTextual() || value.asText().isBlank())
            throw new IllegalArgumentException("Quality finance report has an invalid " + field);
        return value.asText();
    }
    private static String nullableText(JsonNode node, String field) {
        if (!node.has(field)) throw new IllegalArgumentException("Quality finance report is missing " + field);
        return node.get(field).isNull() ? null : text(node,field);
    }
    private static long number(JsonNode node, String field) {
        var value = node.get(field);
        if (value == null || !value.isIntegralNumber() || !value.canConvertToLong() || value.longValue() < 0)
            throw new IllegalArgumentException("Quality finance report has an invalid " + field);
        return value.longValue();
    }
    private static BigDecimal minor(JsonNode node, String field, boolean signedNullable) {
        if (signedNullable && node.has(field) && node.get(field).isNull()) return null;
        String value = text(node, field);
        if (!value.matches(signedNullable ? "-?[0-9]{1,40}" : "[0-9]{1,40}"))
            throw new IllegalArgumentException("Quality finance report has an invalid " + field);
        return new BigDecimal(value);
    }
    public static BigDecimal major(BigDecimal minor, String currency) {
        if (minor == null) return null;
        int digits = Set.of("ISK", "UGX").contains(currency) ? 2 : Currency.getInstance(currency).getDefaultFractionDigits();
        if (digits < 0) throw new IllegalArgumentException("Quality account currency has no monetary unit");
        return minor.movePointLeft(digits);
    }
    public record Ad(String adId, String adsetId) {}
    public record Campaign(String campaignId, String productId, String brandId, List<String> adsets, List<Ad> ads) {}
    public record Scope(String campaignId, String adsetId, String adId) {}
    public record Request(UUID accountId, String currency, String timezone, LocalDate from, LocalDate to,
            List<Campaign> campaigns, List<Scope> scopes) {}
    private record RowKey(Scope scope, LocalDate day) {}
    public record Report(Instant asOf, List<Row> rows) {}
    public record Row(Scope scope, LocalDate day, long storeCount, long purchases, BigDecimal gross,
            BigDecimal refunded, BigDecimal pendingRefund, BigDecimal disputed, BigDecimal settlementNet,
            long refundedOrders, long disputedOrders, long incompletePayments, long foreignPayments,
            long unattributedOrders, long unvalidatedOrders, long pendingEvents) {
        public boolean paymentsComplete() {
            return storeCount > 0 && incompletePayments == 0 && foreignPayments == 0
                    && unattributedOrders == 0 && unvalidatedOrders == 0 && pendingEvents == 0;
        }
    }
}
