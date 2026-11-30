package dev.aidropshipping.metaadsexchange.meta.application;

import org.junit.jupiter.api.Test;
import org.springframework.data.domain.Pageable;
import org.springframework.test.util.ReflectionTestUtils;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaCatalogEntity;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaCatalogProductEntity;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaCatalogProductRepository;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaCatalogRepository;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaProductFeedEntity;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaProductFeedRepository;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaProductSetEntity;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaProductSetRepository;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.UUID;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class MetaCatalogSyncSchedulerTests {

    private static final UUID ACCOUNT_ID = UUID.fromString("27412a67-648b-4aaa-b12d-53d5a195810d");
    private static final Instant NOW = Instant.parse("2026-06-21T12:00:00Z");

    private final MetaCatalogRepository repository = mock(MetaCatalogRepository.class);
    private final MetaProductSetRepository productSetRepository = mock(MetaProductSetRepository.class);
    private final MetaProductFeedRepository productFeedRepository = mock(MetaProductFeedRepository.class);
    private final MetaCatalogProductRepository productRepository = mock(MetaCatalogProductRepository.class);
    private final MetaCatalogService service = mock(MetaCatalogService.class);
    private final MetaCatalogSyncScheduler scheduler = new MetaCatalogSyncScheduler(
            repository,
            productSetRepository,
            productFeedRepository,
            productRepository,
            service,
            Clock.fixed(NOW, ZoneOffset.UTC)
    );

    @Test
    void syncsDueCatalogsUsingConfiguredStaleWindow() {
        ReflectionTestUtils.setField(scheduler, "batchSize", 10);
        ReflectionTestUtils.setField(scheduler, "staleAfter", Duration.ofHours(2));
        MetaCatalogEntity first = catalog("catalog-1");
        MetaCatalogEntity second = catalog("catalog-2");
        when(repository.findDueForSync(eq(NOW.minus(Duration.ofHours(2))), any(Pageable.class)))
                .thenReturn(List.of(first, second));
        emptyChildResources();

        scheduler.syncDueCatalogs();

        verify(service).syncCatalog(ACCOUNT_ID, "user-1", first.getId());
        verify(service).syncCatalog(ACCOUNT_ID, "user-1", second.getId());
    }

    @Test
    void continuesWithRemainingCatalogsWhenOneSyncFails() {
        ReflectionTestUtils.setField(scheduler, "batchSize", 10);
        ReflectionTestUtils.setField(scheduler, "staleAfter", Duration.ofHours(2));
        MetaCatalogEntity first = catalog("catalog-1");
        MetaCatalogEntity second = catalog("catalog-2");
        when(repository.findDueForSync(eq(NOW.minus(Duration.ofHours(2))), any(Pageable.class)))
                .thenReturn(List.of(first, second));
        emptyChildResources();
        doThrow(new IllegalStateException("boom")).when(service).syncCatalog(ACCOUNT_ID, "user-1", first.getId());

        scheduler.syncDueCatalogs();

        verify(service).syncCatalog(ACCOUNT_ID, "user-1", first.getId());
        verify(service).syncCatalog(ACCOUNT_ID, "user-1", second.getId());
    }

    @Test
    void syncsDueCatalogChildResources() {
        ReflectionTestUtils.setField(scheduler, "batchSize", 10);
        ReflectionTestUtils.setField(scheduler, "staleAfter", Duration.ofHours(2));
        MetaProductSetEntity productSet = productSet();
        MetaProductFeedEntity feed = productFeed();
        MetaCatalogProductEntity product = product();
        when(repository.findDueForSync(eq(NOW.minus(Duration.ofHours(2))), any(Pageable.class))).thenReturn(List.of());
        when(productSetRepository.findDueForSync(eq(NOW.minus(Duration.ofHours(2))), any(Pageable.class)))
                .thenReturn(List.of(productSet));
        when(productFeedRepository.findDueForSync(eq(NOW.minus(Duration.ofHours(2))), any(Pageable.class)))
                .thenReturn(List.of(feed));
        when(productRepository.findDueForSync(eq(NOW.minus(Duration.ofHours(2))), any(Pageable.class)))
                .thenReturn(List.of(product));

        scheduler.syncDueCatalogs();

        verify(service).syncProductSet(ACCOUNT_ID, "user-1", productSet.getCatalogId(), productSet.getId());
        verify(service).syncProductFeed(ACCOUNT_ID, "user-1", feed.getCatalogId(), feed.getId());
        verify(service).syncProduct(ACCOUNT_ID, "user-1", product.getCatalogId(), product.getId());
    }

    private static MetaCatalogEntity catalog(String metaCatalogId) {
        MetaCatalogEntity catalog = MetaCatalogEntity.pending(
                "user-1",
                ACCOUNT_ID,
                "business-1",
                "Catalog " + metaCatalogId,
                "COMMERCE",
                "{}"
        );
        catalog.sent(metaCatalogId, "{\"id\":\"%s\"}".formatted(metaCatalogId));
        return catalog;
    }

    private void emptyChildResources() {
        when(productSetRepository.findDueForSync(eq(NOW.minus(Duration.ofHours(2))), any(Pageable.class)))
                .thenReturn(List.of());
        when(productFeedRepository.findDueForSync(eq(NOW.minus(Duration.ofHours(2))), any(Pageable.class)))
                .thenReturn(List.of());
        when(productRepository.findDueForSync(eq(NOW.minus(Duration.ofHours(2))), any(Pageable.class)))
                .thenReturn(List.of());
    }

    private static MetaProductSetEntity productSet() {
        MetaProductSetEntity productSet = MetaProductSetEntity.pending(
                "user-1",
                ACCOUNT_ID,
                UUID.randomUUID(),
                "catalog-1",
                "All products",
                "{}",
                "{}"
        );
        productSet.sent("set-1", "{\"id\":\"set-1\"}");
        return productSet;
    }

    private static MetaProductFeedEntity productFeed() {
        MetaProductFeedEntity feed = MetaProductFeedEntity.pending(
                "user-1",
                ACCOUNT_ID,
                UUID.randomUUID(),
                "catalog-1",
                "Daily feed",
                "https://example.com/feed.csv",
                null,
                "{}"
        );
        feed.sent("feed-1", "{\"id\":\"feed-1\"}");
        return feed;
    }

    private static MetaCatalogProductEntity product() {
        MetaCatalogProductEntity product = MetaCatalogProductEntity.pending(
                MetaCatalogProductEntity.MetaCatalogProductCreation.builder()
                        .ownerUserId("user-1")
                        .metaAccountId(ACCOUNT_ID)
                        .catalogId(UUID.randomUUID())
                        .metaCatalogId("catalog-1")
                        .retailerId("SKU-1")
                        .name("Product")
                        .availability("in stock")
                        .condition("new")
                        .price("10.00")
                        .currency("PLN")
                        .url("https://example.com/p")
                        .imageUrl("https://example.com/p.jpg")
                        .brand("Brand")
                        .requestPayload("{}")
                        .build()
        );
        product.sent("product-1", "{\"id\":\"product-1\"}");
        return product;
    }
}
