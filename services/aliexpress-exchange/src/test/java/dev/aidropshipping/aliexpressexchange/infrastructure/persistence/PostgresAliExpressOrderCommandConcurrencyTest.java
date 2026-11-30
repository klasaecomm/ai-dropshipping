package dev.aidropshipping.aliexpressexchange.infrastructure.persistence;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.util.List;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import dev.aidropshipping.aliexpressexchange.domain.model.AliExpressOrderConflictException;
import dev.aidropshipping.aliexpressexchange.domain.model.AliExpressProductId;
import dev.aidropshipping.aliexpressexchange.domain.model.AliExpressSkuId;
import dev.aidropshipping.aliexpressexchange.domain.model.AliExpressSourcePreference;
import dev.aidropshipping.aliexpressexchange.domain.model.CustomerShippingAddress;
import dev.aidropshipping.aliexpressexchange.domain.model.DropshippingOrder;
import dev.aidropshipping.aliexpressexchange.domain.model.DropshippingOrderLine;
import dev.aidropshipping.aliexpressexchange.domain.model.LocalProductId;
import dev.aidropshipping.aliexpressexchange.domain.model.ProductAliExpressMapping;
import dev.aidropshipping.aliexpressexchange.domain.port.AliExpressOrderCommandPort;
import dev.aidropshipping.aliexpressexchange.domain.port.AliExpressDropshippingPort;
import dev.aidropshipping.aliexpressexchange.domain.service.DropshippingFulfillmentService;

@SpringBootTest
@Testcontainers(disabledWithoutDocker = true)
class PostgresAliExpressOrderCommandConcurrencyTest {

    @Container
    private static final PostgreSQLContainer<?> POSTGRES = new PostgreSQLContainer<>("postgres:16-alpine")
            .withDatabaseName("aliexpress_exchange")
            .withUsername("postgres")
            .withPassword("postgres");

    @Autowired
    private AliExpressOrderCommandPort commands;

    @Autowired
    private JpaAliExpressOrderCommandRepository repository;

    @Autowired
    private DropshippingFulfillmentService fulfillmentService;

    @Autowired
    private org.springframework.jdbc.core.JdbcTemplate jdbc;

    @MockitoBean
    private AliExpressDropshippingPort aliExpress;

    @DynamicPropertySource
    static void postgresProperties(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        registry.add("spring.datasource.username", POSTGRES::getUsername);
        registry.add("spring.datasource.password", POSTGRES::getPassword);
        registry.add("spring.datasource.driver-class-name", () -> "org.postgresql.Driver");
    }

    @AfterEach
    void clean() {
        repository.deleteAll();
    }

    @Test
    void reserve_SameExternalOrderIdConcurrently_CreatesExactlyOneSubmissionOwner() throws Exception {
        String externalOrderId = "STORE-concurrent-" + UUID.randomUUID();
        String fingerprint = "a".repeat(64);
        CyclicBarrier startTogether = new CyclicBarrier(2);

        try (ExecutorService executor = Executors.newFixedThreadPool(2)) {
            List<Future<ReservationOutcome>> outcomes = executor.invokeAll(List.of(
                    reserveAtBarrier(startTogether, externalOrderId, fingerprint),
                    reserveAtBarrier(startTogether, externalOrderId, fingerprint)
            ));

            List<ReservationOutcome> results = outcomes.stream().map(this::resultOf).toList();

            assertThat(results).containsExactlyInAnyOrder(
                    ReservationOutcome.RESERVED,
                    ReservationOutcome.CONFLICT
            );
        }

        AliExpressOrderCommandEntity command = repository.findById(externalOrderId).orElseThrow();
        assertThat(command.getStatus()).isEqualTo("SUBMITTING");
        assertThat(command.getAttemptCount()).isEqualTo(1);
        assertThat(command.getRequestFingerprint()).isEqualTo(fingerprint);
    }

    @Test
    void placeOrder_AliExpressTimeoutAfterSubmission_RecordsUnknownAndBlocksRedelivery() {
        String localProductId = "product-timeout-" + UUID.randomUUID();
        String externalOrderId = "STORE-timeout-" + UUID.randomUUID();
        fulfillmentService.mapProductToAliExpress(new ProductAliExpressMapping(
                new LocalProductId(localProductId),
                new AliExpressProductId("100500123"),
                new AliExpressSkuId("12000000000000001")
        ));
        when(aliExpress.placeOrder(any())).thenThrow(new RuntimeException("timeout after request write"));

        DropshippingOrder order = new DropshippingOrder(
                externalOrderId,
                new CustomerShippingAddress(
                        "Jan Kowalski",
                        "+48123123123",
                        "jan@example.com",
                        "PL",
                        "Pomorskie",
                        "Gdansk",
                        "Dluga 1",
                        null,
                        "80-001"
                ),
                List.of(new DropshippingOrderLine(
                        new LocalProductId(localProductId),
                        1,
                        AliExpressSourcePreference.ALLOW_BACKUP,
                        null
                )),
                "CAINIAO_STANDARD"
        );

        assertThatThrownBy(() -> fulfillmentService.placeAliExpressOrder(order))
                .isInstanceOf(RuntimeException.class)
                .hasMessageContaining("timeout after request write");
        assertThatThrownBy(() -> fulfillmentService.placeAliExpressOrder(order))
                .isInstanceOf(AliExpressOrderConflictException.class);

        assertThat(repository.findById(externalOrderId).orElseThrow())
                .satisfies(command -> {
                    assertThat(command.getStatus()).isEqualTo("UNKNOWN");
                    assertThat(command.getAttemptCount()).isEqualTo(1);
                    assertThat(command.getLastError()).contains("timeout after request write");
                });
        verify(aliExpress, times(1)).placeOrder(any());
    }

    @Test
    void replaysSucceededOrderAfterTheProductSourceHasBeenRemoved() {
        String localId = "product-replay-" + UUID.randomUUID();
        String externalId = "STORE-replay-" + UUID.randomUUID();
        fulfillmentService.mapProductToAliExpress(new ProductAliExpressMapping(
                new LocalProductId(localId), new AliExpressProductId("100500123"), new AliExpressSkuId("12000000000000001")));
        var order = new DropshippingOrder(externalId,
                new CustomerShippingAddress("Local Fixture", "+48123123123", "fixture@example.test", "PL", "Pomorskie", "Gdansk", "Dluga 1", null, "80-001"),
                List.of(new DropshippingOrderLine(new LocalProductId(localId), 1, AliExpressSourcePreference.ALLOW_BACKUP, null)), "CAINIAO_STANDARD");
        var placed = new dev.aidropshipping.aliexpressexchange.domain.model.PlacedAliExpressOrder("ALI-REPLAY", "{}");
        when(aliExpress.placeOrder(any())).thenReturn(placed);
        assertThat(fulfillmentService.placeAliExpressOrder(order)).isEqualTo(placed);
        jdbc.update("DELETE FROM product_aliexpress_sources WHERE local_product_id=?", localId);
        assertThat(fulfillmentService.placeAliExpressOrder(order)).isEqualTo(placed);
        var changed = new DropshippingOrder(externalId, order.shippingAddress(),
                List.of(new DropshippingOrderLine(new LocalProductId(localId), 2, AliExpressSourcePreference.ALLOW_BACKUP, null)), order.logisticsServiceName());
        assertThatThrownBy(() -> fulfillmentService.placeAliExpressOrder(changed)).isInstanceOf(AliExpressOrderConflictException.class);
        assertThat(repository.findById(externalId).orElseThrow().getAttemptCount()).isEqualTo(1);
        verify(aliExpress, times(1)).placeOrder(any());
    }

    private Callable<ReservationOutcome> reserveAtBarrier(
            CyclicBarrier startTogether,
            String externalOrderId,
            String fingerprint
    ) {
        return () -> {
            startTogether.await();
            try {
                commands.reserve(externalOrderId, fingerprint);
                return ReservationOutcome.RESERVED;
            } catch (AliExpressOrderConflictException exception) {
                return ReservationOutcome.CONFLICT;
            }
        };
    }

    private ReservationOutcome resultOf(Future<ReservationOutcome> future) {
        try {
            return future.get();
        } catch (Exception exception) {
            throw new AssertionError("Concurrent reservation task failed", exception);
        }
    }

    private enum ReservationOutcome {
        RESERVED,
        CONFLICT
    }
}
