package dev.aidropshipping.aliexpressexchange.infrastructure.persistence;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.Optional;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.concurrent.atomic.AtomicBoolean;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.ArgumentMatchers.eq;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import dev.aidropshipping.aliexpressexchange.domain.model.*;
import dev.aidropshipping.aliexpressexchange.domain.port.ProductSourcingStrategyRepository;
import dev.aidropshipping.aliexpressexchange.domain.service.DropshippingFulfillmentService;
import dev.aidropshipping.aliexpressexchange.domain.service.AliExpressSourceSelectionException;

@SpringBootTest
@Testcontainers(disabledWithoutDocker = true)
class PostgresProductSourcingIntegrityTest {
    @Container
    static final PostgreSQLContainer<?> POSTGRES = new PostgreSQLContainer<>("postgres:16-alpine")
            .withDatabaseName("aliexpress_exchange").withUsername("postgres").withPassword("postgres");
    @DynamicPropertySource
    static void properties(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url",POSTGRES::getJdbcUrl);
        registry.add("spring.datasource.username",POSTGRES::getUsername);
        registry.add("spring.datasource.password",POSTGRES::getPassword);
        registry.add("spring.datasource.driver-class-name",()->"org.postgresql.Driver");
    }
    @Autowired DropshippingFulfillmentService service;
    @MockitoSpyBean ProductSourcingStrategyRepository repository;
    @Autowired dev.aidropshipping.aliexpressexchange.api.AliExpressOAuthStateStore oauthStates;

    @Test
    void addingAndReorderingSourcesKeepsTheirIdsAndSubsequentEditWorks() {
        LocalProductId product = new LocalProductId("source-stability-"+UUID.randomUUID());
        AliExpressSourceCandidate first = service.saveProductSource(source(product,null,1,AliExpressSourceType.PRIMARY,"101"));
        AliExpressSourceCandidate backup = service.saveProductSource(source(product,null,2,AliExpressSourceType.BACKUP,"102"));
        assertThat(repository.findSource(product,first.sourceId())).isPresent();
        ProductSourcingStrategy reordered = service.reorderProductSources(product,Map.of(first.sourceId(),2,backup.sourceId(),1));
        assertThat(reordered.sources()).extracting(AliExpressSourceCandidate::sourceId).containsExactly(backup.sourceId(),first.sourceId());
        AliExpressSourceCandidate changed = service.saveProductSource(source(product,first.sourceId(),2,AliExpressSourceType.PRIMARY,"999"));
        assertThat(changed.sourceId()).isEqualTo(first.sourceId());
        assertThat(changed.aliExpressSkuId().value()).isEqualTo("999");
        service.deleteProductSource(product,backup.sourceId());
        assertThat(repository.findByLocalProductId(product).orElseThrow().sources()).hasSize(1);
    }
    @Test
    void rejectedForeignSourceIdDoesNotDeleteEitherProductsStrategy() {
        LocalProductId owner = new LocalProductId("owner-"+UUID.randomUUID()), other = new LocalProductId("other-"+UUID.randomUUID());
        AliExpressSourceCandidate a = service.saveProductSource(source(owner,null,1,AliExpressSourceType.PRIMARY,"101"));
        AliExpressSourceCandidate b = service.saveProductSource(source(other,null,1,AliExpressSourceType.PRIMARY,"102"));
        assertThatThrownBy(() -> service.saveProductSourcingStrategy(new ProductSourcingStrategy(owner,List.of(source(owner,b.sourceId(),1,AliExpressSourceType.PRIMARY,"999")))))
                .isInstanceOf(AliExpressSourceSelectionException.class);
        assertThat(repository.findSource(owner,a.sourceId())).isPresent();
        assertThat(repository.findSource(other,b.sourceId())).isPresent();
    }
    @Test
    void concurrentAddsReadTheLatestStrategyWithoutDeletingTheOtherAddition() throws Exception {
        LocalProductId product = new LocalProductId("parallel-add-"+UUID.randomUUID());
        AliExpressSourceCandidate primary = service.saveProductSource(source(product,null,1,AliExpressSourceType.PRIMARY,"101"));
        CountDownLatch firstRead = new CountDownLatch(1), release = new CountDownLatch(1);
        pauseFirstRead(product,firstRead,release);
        try (var executor = Executors.newFixedThreadPool(2)) {
            var a = executor.submit(() -> service.saveProductSource(source(product,null,2,AliExpressSourceType.BACKUP,"102")));
            assertThat(firstRead.await(5,TimeUnit.SECONDS)).isTrue();
            var b = executor.submit(() -> service.saveProductSource(source(product,null,3,AliExpressSourceType.BACKUP,"103")));
            try { assertThatThrownBy(() -> b.get(300,TimeUnit.MILLISECONDS)).isInstanceOf(TimeoutException.class); }
            finally { release.countDown(); }
            var first = a.get(5,TimeUnit.SECONDS); var second = b.get(5,TimeUnit.SECONDS);
            assertThat(repository.findByLocalProductId(product).orElseThrow().sources())
                    .extracting(AliExpressSourceCandidate::sourceId).containsExactly(primary.sourceId(),first.sourceId(),second.sourceId());
        } finally { release.countDown(); }
    }

    @Test
    void concurrentEditAndReorderPreserveBothTheNewSkuAndPriorities() throws Exception {
        LocalProductId product = new LocalProductId("parallel-edit-"+UUID.randomUUID());
        AliExpressSourceCandidate primary = service.saveProductSource(source(product,null,1,AliExpressSourceType.PRIMARY,"101"));
        AliExpressSourceCandidate backup = service.saveProductSource(source(product,null,2,AliExpressSourceType.BACKUP,"102"));
        CountDownLatch firstRead = new CountDownLatch(1), release = new CountDownLatch(1);
        pauseFirstRead(product,firstRead,release);
        try (var executor = Executors.newFixedThreadPool(2)) {
            var edit = executor.submit(() -> service.saveProductSource(source(product,primary.sourceId(),1,AliExpressSourceType.PRIMARY,"999")));
            assertThat(firstRead.await(5,TimeUnit.SECONDS)).isTrue();
            var reorder = executor.submit(() -> service.reorderProductSources(product,Map.of(primary.sourceId(),2,backup.sourceId(),1)));
            try { assertThatThrownBy(() -> reorder.get(300,TimeUnit.MILLISECONDS)).isInstanceOf(TimeoutException.class); }
            finally { release.countDown(); }
            edit.get(5,TimeUnit.SECONDS); reorder.get(5,TimeUnit.SECONDS);
            var saved = repository.findSource(product,primary.sourceId()).orElseThrow();
            assertThat(saved.aliExpressSkuId().value()).isEqualTo("999"); assertThat(saved.priority()).isEqualTo(2);
            assertThat(repository.findSource(product,backup.sourceId()).orElseThrow().priority()).isEqualTo(1);
        } finally { release.countDown(); }
    }

    @Test
    void emptyProductAlreadyHasALockBeforeAnySourceRowExists() throws Exception {
        LocalProductId product = new LocalProductId("empty-lock-"+UUID.randomUUID());
        CountDownLatch held = new CountDownLatch(1), release = new CountDownLatch(1);
        try (var executor = Executors.newFixedThreadPool(2)) {
            var owner = executor.submit(() -> repository.withMutationLock(product,() -> {
                held.countDown();
                try { if (!release.await(5,TimeUnit.SECONDS)) throw new AssertionError("Timed out"); }
                catch(InterruptedException e) { throw new RuntimeException(e); }
                return true;
            }));
            assertThat(held.await(5,TimeUnit.SECONDS)).isTrue();
            var add = executor.submit(() -> service.saveProductSource(source(product,null,1,AliExpressSourceType.PRIMARY,"101")));
            try { assertThatThrownBy(() -> add.get(300,TimeUnit.MILLISECONDS)).isInstanceOf(TimeoutException.class); }
            finally { release.countDown(); }
            owner.get(5,TimeUnit.SECONDS); assertThat(add.get(5,TimeUnit.SECONDS).sourceId()).isNotNull();
        } finally { release.countDown(); }
    }

    @Test
    void oauthNonceCanBeConsumedOnlyOnceAcrossConcurrentPostgresTransactions() throws Exception {
        String state = oauthStates.issue();
        try (var executor = Executors.newFixedThreadPool(2)) {
            var tasks = executor.invokeAll(List.of(
                () -> consumeOAuth(state), () -> consumeOAuth(state)));
            assertThat(List.of(tasks.get(0).get(),tasks.get(1).get())).containsExactlyInAnyOrder(true,false);
        }
    }
    boolean consumeOAuth(String state) {
        try { oauthStates.consume(state); return true; }
        catch (dev.aidropshipping.aliexpressexchange.api.AliExpressOAuthStateException used) { return false; }
    }

    void pauseFirstRead(LocalProductId product,CountDownLatch firstRead,CountDownLatch release) {
        AtomicBoolean first = new AtomicBoolean(true);
        doAnswer(invocation -> {
            Optional<ProductSourcingStrategy> result = (Optional<ProductSourcingStrategy>) invocation.callRealMethod();
            if (first.compareAndSet(true,false)) {
                firstRead.countDown();
                if (!release.await(5,TimeUnit.SECONDS)) throw new AssertionError("Timed out waiting to release read");
            }
            return result;
        }).when(repository).findByLocalProductId(eq(product));
    }

    AliExpressSourceCandidate source(LocalProductId product,Long id,int priority,AliExpressSourceType type,String sku) {
        return new AliExpressSourceCandidate(id,product,type,priority,new AliExpressProductId("100500123"),new AliExpressSkuId(sku),"POST",true,null);
    }
}
