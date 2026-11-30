package dev.aidropshipping.metaadsexchange.automation.application;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import java.math.BigDecimal;
import java.time.*;
import java.util.*;
import static org.assertj.core.api.Assertions.*;
import static dev.aidropshipping.metaadsexchange.automation.application.QualityFinanceSourceClient.*;

class QualityFinanceSourceClientTests {
    final ObjectMapper mapper=new ObjectMapper().findAndRegisterModules();
    final Instant now=Instant.parse("2026-09-09T00:00:00Z");
    final Request request=new Request(UUID.randomUUID(),"PLN","Europe/Warsaw",LocalDate.of(2026,9,8),LocalDate.of(2026,9,8),
            List.of(),List.of(new Scope("100001",null,null)));
    ObjectNode report() throws Exception {
        var report=(ObjectNode)mapper.readTree("""
          {"version":1,"currency":"PLN","timezone":"Europe/Warsaw","asOf":"2026-09-09T00:00:00Z","rows":[
            {"campaignId":"100001","adsetId":null,"adId":null,"snapshotDate":"2026-09-08","storeCount":1,
             "purchases":1,"gross":"10999","refunded":"1234","pendingRefund":"0","disputed":"0","settlementNet":"9500",
             "refundedOrders":1,"disputedOrders":0,"incompletePayments":0,"foreignPayments":0,
             "unattributedOrders":0,"unvalidatedOrders":0,"pendingEvents":0}]}
          """);
        report.put("accountId",request.accountId().toString());return report;
    }
    ObjectNode row(ObjectNode report) {return (ObjectNode)report.get("rows").get(0);}
    @Test void exactMoneyAndKnownPayments() throws Exception {
        var report=parse(report(),request,now);
        assertThat(report.rows().getFirst().paymentsComplete()).isTrue();
        assertThat(major(report.rows().getFirst().gross(),"PLN")).isEqualByComparingTo("109.99");
        assertThat(major(new BigDecimal("9007199254740993"),"PLN")).isEqualByComparingTo("90071992547409.93");
        assertThat(major(new BigDecimal("-265"),"PLN")).isEqualByComparingTo("-2.65");
        assertThat(major(new BigDecimal("1234"),"JPY")).isEqualByComparingTo("1234");
        assertThat(major(new BigDecimal("1234"),"KWD")).isEqualByComparingTo("1.234");
        assertThat(major(new BigDecimal("123400"),"ISK")).isEqualByComparingTo("1234");
    }
    @ParameterizedTest @ValueSource(strings={"incompletePayments","foreignPayments","unattributedOrders","unvalidatedOrders","pendingEvents"})
    void incompleteFlagsNeverBecomeConfirmedZero(String field) throws Exception {
        var report=report();row(report).put(field,1);assertThat(parse(report,request,now).rows().getFirst().paymentsComplete()).isFalse();
    }
    @Test void noStoreDoesNotEstablishAbsenceOfPurchases() throws Exception {
        var report=report();row(report).put("storeCount",0);assertThat(parse(report,request,now).rows().getFirst().paymentsComplete()).isFalse();
    }
    @Test void unknownNetRemainsUnknownWhileSalesCanBeKnown() throws Exception {
        var report=report();row(report).putNull("settlementNet");var row=parse(report,request,now).rows().getFirst();
        assertThat(row.paymentsComplete()).isTrue();assertThat(row.settlementNet()).isNull();
    }
    @ParameterizedTest @ValueSource(strings={"accountId","currency","timezone","asOf"})
    void rejectsWrongIdentityOrMetadata(String field) throws Exception {
        var report=report();report.put(field,"wrong");assertThatThrownBy(()->parse(report,request,now)).isInstanceOf(RuntimeException.class);
    }
    @ParameterizedTest @ValueSource(strings={"2026-09-08T23:44:59Z","2026-09-09T00:00:31Z"})
    void rejectsStaleOrFutureReport(String date) throws Exception {
        var report=report();report.put("asOf",date);assertThatThrownBy(()->parse(report,request,now)).hasMessageContaining("fresh");
    }
    @Test void rejectsMissingDuplicateOrForeignScope() throws Exception {
        var report=report();report.withArray("rows").add(row(report).deepCopy());assertThatThrownBy(()->parse(report,request,now)).hasMessageContaining("duplicate");
        report.withArray("rows").removeAll();assertThatThrownBy(()->parse(report,request,now)).hasMessageContaining("missing days");
        var foreign=report();row(foreign).put("campaignId","999999");assertThatThrownBy(()->parse(foreign,request,now)).hasMessageContaining("foreign scope");
    }
    @ParameterizedTest @ValueSource(strings={"gross","refunded","purchases","pendingEvents","settlementNet"})
    void rejectsMissingFields(String field) throws Exception {
        var report=report();row(report).remove(field);assertThatThrownBy(()->parse(report,request,now)).hasMessageContaining(field);
    }
    @Test void rejectsFractionalCountAndNumberInsteadOfExactMinorString() throws Exception {
        var report=report();row(report).put("purchases",1.5);assertThatThrownBy(()->parse(report,request,now)).hasMessageContaining("purchases");
        var money=report();row(money).put("gross",10999);assertThatThrownBy(()->parse(money,request,now)).hasMessageContaining("gross");
    }
    @Test void rejectsImpossibleConfirmedAdjustments() throws Exception {
        var report=report();row(report).put("refunded","11000");assertThatThrownBy(()->parse(report,request,now)).hasMessageContaining("adjustments");
    }
    @Test void unconfiguredSourceCannotProduceVerifiedEvidence() {
        assertThatThrownBy(()->new QualityFinanceSourceClient("","",mapper).read(request)).hasMessageContaining("not configured");
    }
    @Test void readsOverHttpWithDedicatedKeyAndDoesNotFollowRedirects() throws Exception {
        var server=com.sun.net.httpserver.HttpServer.create(new java.net.InetSocketAddress("127.0.0.1",0),0);
        var expectedKey="test-only-dedicated-quality-key-123456789";
        var observed=new java.util.concurrent.atomic.AtomicReference<String>();
        var body=report();body.put("asOf",Instant.now().toString());
        var bytes=mapper.writeValueAsBytes(body);
        server.createContext("/source",exchange->{observed.set(exchange.getRequestHeaders().getFirst("x-quality-source-key"));exchange.sendResponseHeaders(200,bytes.length);exchange.getResponseBody().write(bytes);exchange.close();});
        server.createContext("/redirect",exchange->{exchange.getResponseHeaders().set("Location","/source");exchange.sendResponseHeaders(302,-1);exchange.close();});
        server.start();try {
            String url="http://127.0.0.1:"+server.getAddress().getPort();
            assertThat(new QualityFinanceSourceClient(url+"/source",expectedKey,mapper).read(request).rows()).hasSize(1);
            assertThat(observed.get()).isEqualTo(expectedKey);observed.set(null);
            assertThatThrownBy(()->new QualityFinanceSourceClient(url+"/redirect",expectedKey,mapper).read(request)).hasMessageContaining("complete report");
            assertThat(observed.get()).isNull();
        } finally {server.stop(0);}
    }
    @Test void sendsIsoDatesEvenWithApplicationMapperTimestampDefaults() throws Exception {
        assertThat(mapper.isEnabled(com.fasterxml.jackson.databind.SerializationFeature.WRITE_DATES_AS_TIMESTAMPS)).isTrue();
        var server=com.sun.net.httpserver.HttpServer.create(new java.net.InetSocketAddress("127.0.0.1",0),0);
        var received=new java.util.concurrent.atomic.AtomicReference<com.fasterxml.jackson.databind.JsonNode>();
        var body=report();body.put("asOf",Instant.now().toString());var bytes=mapper.writeValueAsBytes(body);
        server.createContext("/source",exchange->{
            var json=mapper.readTree(exchange.getRequestBody());received.set(json);
            boolean valid=json.path("from").isTextual() && json.path("to").isTextual()
                    && request.from().toString().equals(json.path("from").asText())
                    && request.to().toString().equals(json.path("to").asText());
            exchange.sendResponseHeaders(valid?200:400,bytes.length);exchange.getResponseBody().write(bytes);exchange.close();
        });
        server.start();try {
            var result=new QualityFinanceSourceClient("http://127.0.0.1:"+server.getAddress().getPort()+"/source","test-only-dedicated-quality-key-123456789",mapper).read(request);
            assertThat(result.rows()).hasSize(1);
            assertThat(received.get().path("accountId").asText()).isEqualTo(request.accountId().toString());
            assertThat(received.get().path("scopes").size()).isEqualTo(request.scopes().size());
            assertThat(mapper.isEnabled(com.fasterxml.jackson.databind.SerializationFeature.WRITE_DATES_AS_TIMESTAMPS)).isTrue();
        } finally {server.stop(0);}
    }

}
