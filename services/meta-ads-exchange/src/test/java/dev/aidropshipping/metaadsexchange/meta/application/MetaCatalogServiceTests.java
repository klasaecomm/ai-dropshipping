package dev.aidropshipping.metaadsexchange.meta.application;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAccountEntity;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaCatalogEntity;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaCatalogProductBatchEntity;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaCatalogProductBatchRepository;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaCatalogProductEntity;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaCatalogProductRepository;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaCatalogRepository;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaOperationStatus;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaProductFeedEntity;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaProductFeedRepository;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaProductFeedUploadEntity;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaProductFeedUploadRepository;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaProductSetEntity;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaProductSetRepository;
import dev.aidropshipping.metaadsexchange.web.dto.MetaCatalogCreateRequest;
import dev.aidropshipping.metaadsexchange.web.dto.MetaCatalogProductBatchItemRequest;
import dev.aidropshipping.metaadsexchange.web.dto.MetaCatalogProductBatchRequest;
import dev.aidropshipping.metaadsexchange.web.dto.MetaCatalogProductCreateRequest;
import dev.aidropshipping.metaadsexchange.web.dto.MetaCatalogUpdateRequest;
import dev.aidropshipping.metaadsexchange.web.dto.MetaProductFeedCreateRequest;
import dev.aidropshipping.metaadsexchange.web.dto.MetaProductSetCreateRequest;

import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class MetaCatalogServiceTests {

    private static final UUID ACCOUNT_ID = UUID.fromString("27412a67-648b-4aaa-b12d-53d5a195810d");

    private final MetaAccountService accountService = mock(MetaAccountService.class);
    private final MetaTokenEncryptionService encryptionService = mock(MetaTokenEncryptionService.class);
    private final MetaCatalogRepository catalogRepository = mock(MetaCatalogRepository.class);
    private final MetaProductSetRepository productSetRepository = mock(MetaProductSetRepository.class);
    private final MetaProductFeedRepository productFeedRepository = mock(MetaProductFeedRepository.class);
    private final MetaProductFeedUploadRepository productFeedUploadRepository = mock(MetaProductFeedUploadRepository.class);
    private final MetaCatalogProductBatchRepository productBatchRepository = mock(MetaCatalogProductBatchRepository.class);
    private final MetaCatalogProductRepository productRepository = mock(MetaCatalogProductRepository.class);
    private final MetaGraphApiClient graphApiClient = mock(MetaGraphApiClient.class);
    private final ObjectMapper objectMapper = new ObjectMapper().findAndRegisterModules();
    private final MetaCatalogService service = new MetaCatalogService(
            accountService,
            encryptionService,
            catalogRepository,
            productSetRepository,
            productFeedRepository,
            productFeedUploadRepository,
            productBatchRepository,
            productRepository,
            graphApiClient,
            objectMapper
    );

    @BeforeEach
    void delegateRateLimitedGraphApiCallsToLegacyMockMethods() {
        when(graphApiClient.post(any(MetaAccountEntity.class), anyString(), anyString(), anyString(), any()))
                .thenAnswer(invocation -> graphApiClient.post(
                        invocation.getArgument(2),
                        invocation.getArgument(3),
                        invocation.getArgument(4)
                ));
        when(graphApiClient.get(any(MetaAccountEntity.class), anyString(), anyString(), anyString(), any()))
                .thenAnswer(invocation -> graphApiClient.get(
                        invocation.getArgument(2),
                        invocation.getArgument(3),
                        invocation.getArgument(4)
                ));
        when(graphApiClient.delete(any(MetaAccountEntity.class), anyString(), anyString(), anyString()))
                .thenAnswer(invocation -> graphApiClient.delete(
                        invocation.getArgument(2),
                        invocation.getArgument(3)
                ));
    }

    @Test
    void createsCatalogThroughBusinessOwnedProductCatalogsEdge() {
        setupCommonMocks();
        when(graphApiClient.post(any(), any(), any())).thenReturn("{\"id\":\"catalog-1\"}");
        when(graphApiClient.idFrom("{\"id\":\"catalog-1\"}")).thenReturn("catalog-1");

        MetaCatalogEntity catalog = service.createCatalog(ACCOUNT_ID, "user-1",
                new MetaCatalogCreateRequest("Main Catalog", null, "commerce"));

        ArgumentCaptor<Map<String, Object>> payload = ArgumentCaptor.captor();
        verify(graphApiClient).post(eq("/business-1/owned_product_catalogs"), eq("access-token"), payload.capture());
        assertThat(payload.getValue())
                .containsEntry("name", "Main Catalog")
                .containsEntry("vertical", "COMMERCE");
        assertThat(catalog.getBusinessId()).isEqualTo("business-1");
        assertThat(catalog.getMetaCatalogId()).isEqualTo("catalog-1");
        assertThat(catalog.getStatus()).isEqualTo(MetaOperationStatus.SENT);
    }

    @Test
    void updatesCatalogThroughMetaCatalogEdge() {
        setupCommonMocks();
        MetaCatalogEntity catalog = sentCatalog();
        when(catalogRepository.findByIdAndOwnerUserIdAndMetaAccountId(catalog.getId(), "user-1", ACCOUNT_ID))
                .thenReturn(Optional.of(catalog));
        when(graphApiClient.post(any(), any(), any())).thenReturn("{\"success\":true}");

        MetaCatalogEntity result = service.updateCatalog(ACCOUNT_ID, "user-1", catalog.getId(),
                new MetaCatalogUpdateRequest("Updated Catalog", "commerce"));

        ArgumentCaptor<Map<String, Object>> payload = ArgumentCaptor.captor();
        verify(graphApiClient).post(eq("/catalog-1"), eq("access-token"), payload.capture());
        assertThat(payload.getValue())
                .containsEntry("name", "Updated Catalog")
                .containsEntry("vertical", "COMMERCE");
        assertThat(result.getName()).isEqualTo("Updated Catalog");
        assertThat(result.getVertical()).isEqualTo("COMMERCE");
        assertThat(result.getStatus()).isEqualTo(MetaOperationStatus.SENT);
    }

    @Test
    void syncsCatalogNameAndVerticalFromMeta() {
        setupCommonMocks();
        MetaCatalogEntity catalog = sentCatalog();
        when(catalogRepository.findByIdAndOwnerUserIdAndMetaAccountId(catalog.getId(), "user-1", ACCOUNT_ID))
                .thenReturn(Optional.of(catalog));
        when(graphApiClient.get(eq("/catalog-1"), eq("access-token"), any()))
                .thenReturn("{\"id\":\"catalog-1\",\"name\":\"Synced Catalog\",\"vertical\":\"COMMERCE\"}");

        MetaCatalogEntity result = service.syncCatalog(ACCOUNT_ID, "user-1", catalog.getId());

        ArgumentCaptor<Map<String, Object>> query = ArgumentCaptor.captor();
        verify(graphApiClient).get(eq("/catalog-1"), eq("access-token"), query.capture());
        assertThat(query.getValue()).containsEntry("fields", "id,name,vertical");
        assertThat(result.getName()).isEqualTo("Synced Catalog");
        assertThat(result.getVertical()).isEqualTo("COMMERCE");
        assertThat(result.getLastSyncedAt()).isNotNull();
    }

    @Test
    void deletesCatalogThroughMetaCatalogEdge() {
        setupCommonMocks();
        MetaCatalogEntity catalog = sentCatalog();
        when(catalogRepository.findByIdAndOwnerUserIdAndMetaAccountId(catalog.getId(), "user-1", ACCOUNT_ID))
                .thenReturn(Optional.of(catalog));
        when(graphApiClient.delete("/catalog-1", "access-token")).thenReturn("{\"success\":true}");

        MetaCatalogEntity result = service.deleteCatalog(ACCOUNT_ID, "user-1", catalog.getId());

        verify(graphApiClient).delete("/catalog-1", "access-token");
        assertThat(result.getStatus()).isEqualTo(MetaOperationStatus.DELETED);
        assertThat(result.getDeletedAt()).isNotNull();
    }

    @Test
    void createsProductSetThroughCatalogProductSetsEdge() {
        setupCommonMocks();
        MetaCatalogEntity catalog = sentCatalog();
        when(catalogRepository.findByIdAndOwnerUserIdAndMetaAccountId(catalog.getId(), "user-1", ACCOUNT_ID))
                .thenReturn(Optional.of(catalog));
        when(graphApiClient.post(any(), any(), any())).thenReturn("{\"id\":\"set-1\"}");
        when(graphApiClient.idFrom("{\"id\":\"set-1\"}")).thenReturn("set-1");

        MetaProductSetEntity productSet = service.createProductSet(ACCOUNT_ID, "user-1", catalog.getId(),
                new MetaProductSetCreateRequest("All products", "{\"retailer_id\":{\"is_any\":[\"SKU-1\"]}}"));

        ArgumentCaptor<Map<String, Object>> payload = ArgumentCaptor.captor();
        verify(graphApiClient).post(eq("/catalog-1/product_sets"), eq("access-token"), payload.capture());
        JsonNode root = objectMapper.valueToTree(payload.getValue());
        assertThat(root.get("name").asText()).isEqualTo("All products");
        assertThat(root.get("filter").get("retailer_id").get("is_any").get(0).asText()).isEqualTo("SKU-1");
        assertThat(productSet.getMetaProductSetId()).isEqualTo("set-1");
        assertThat(productSet.getStatus()).isEqualTo(MetaOperationStatus.SENT);
    }

    @Test
    void updatesSyncsAndDeletesProductSet() {
        setupCommonMocks();
        MetaProductSetEntity productSet = sentProductSet(UUID.randomUUID());
        when(productSetRepository.findByIdAndOwnerUserIdAndMetaAccountIdAndCatalogId(
                productSet.getId(), "user-1", ACCOUNT_ID, productSet.getCatalogId()))
                .thenReturn(Optional.of(productSet));
        when(graphApiClient.post(any(), any(), any())).thenReturn("{\"success\":true}");
        when(graphApiClient.get(eq("/set-1"), eq("access-token"), any()))
                .thenReturn("{\"id\":\"set-1\",\"name\":\"Synced set\",\"filter\":{\"retailer_id\":{\"is_any\":[\"SKU-2\"]}}}");
        when(graphApiClient.delete("/set-1", "access-token")).thenReturn("{\"success\":true}");

        service.updateProductSet(ACCOUNT_ID, "user-1", productSet.getCatalogId(), productSet.getId(),
                new MetaProductSetCreateRequest("Updated set", "{\"retailer_id\":{\"is_any\":[\"SKU-2\"]}}"));
        MetaProductSetEntity synced = service.syncProductSet(ACCOUNT_ID, "user-1", productSet.getCatalogId(), productSet.getId());
        MetaProductSetEntity deleted = service.deleteProductSet(ACCOUNT_ID, "user-1", productSet.getCatalogId(), productSet.getId());

        ArgumentCaptor<Map<String, Object>> payload = ArgumentCaptor.captor();
        verify(graphApiClient).post(eq("/set-1"), eq("access-token"), payload.capture());
        verify(graphApiClient).get(eq("/set-1"), eq("access-token"), any());
        verify(graphApiClient).delete("/set-1", "access-token");
        assertThat(payload.getValue()).containsEntry("name", "Updated set");
        assertThat(synced.getName()).isEqualTo("Synced set");
        assertThat(synced.getLastSyncedAt()).isNotNull();
        assertThat(deleted.getStatus()).isEqualTo(MetaOperationStatus.DELETED);
        assertThat(deleted.getDeletedAt()).isNotNull();
    }

    @Test
    void createsProductFeedThroughCatalogProductFeedsEdge() {
        setupCommonMocks();
        MetaCatalogEntity catalog = sentCatalog();
        when(catalogRepository.findByIdAndOwnerUserIdAndMetaAccountId(catalog.getId(), "user-1", ACCOUNT_ID))
                .thenReturn(Optional.of(catalog));
        when(graphApiClient.post(any(), any(), any())).thenReturn("{\"id\":\"feed-1\"}");
        when(graphApiClient.idFrom("{\"id\":\"feed-1\"}")).thenReturn("feed-1");

        MetaProductFeedEntity feed = service.createProductFeed(ACCOUNT_ID, "user-1", catalog.getId(),
                new MetaProductFeedCreateRequest(
                        "Daily feed",
                        "https://example.com/feed.csv",
                        "{\"interval\":\"DAILY\",\"hour\":3}"
                ));

        ArgumentCaptor<Map<String, Object>> payload = ArgumentCaptor.captor();
        verify(graphApiClient).post(eq("/catalog-1/product_feeds"), eq("access-token"), payload.capture());
        JsonNode root = objectMapper.valueToTree(payload.getValue());
        assertThat(root.get("url").asText()).isEqualTo("https://example.com/feed.csv");
        assertThat(root.get("schedule").get("interval").asText()).isEqualTo("DAILY");
        assertThat(feed.getMetaProductFeedId()).isEqualTo("feed-1");
    }

    @Test
    void updatesSyncsAndDeletesProductFeed() {
        setupCommonMocks();
        MetaProductFeedEntity feed = sentProductFeed(UUID.randomUUID());
        when(productFeedRepository.findByIdAndOwnerUserIdAndMetaAccountIdAndCatalogId(
                feed.getId(), "user-1", ACCOUNT_ID, feed.getCatalogId()))
                .thenReturn(Optional.of(feed));
        when(graphApiClient.post(any(), any(), any())).thenReturn("{\"success\":true}");
        when(graphApiClient.get(eq("/feed-1"), eq("access-token"), any()))
                .thenReturn("{\"id\":\"feed-1\",\"name\":\"Synced feed\",\"url\":\"https://example.com/new.csv\",\"schedule\":{\"interval\":\"DAILY\"}}");
        when(graphApiClient.delete("/feed-1", "access-token")).thenReturn("{\"success\":true}");

        service.updateProductFeed(ACCOUNT_ID, "user-1", feed.getCatalogId(), feed.getId(),
                new MetaProductFeedCreateRequest("Updated feed", "https://example.com/new.csv", "{\"interval\":\"DAILY\"}"));
        MetaProductFeedEntity synced = service.syncProductFeed(ACCOUNT_ID, "user-1", feed.getCatalogId(), feed.getId());
        MetaProductFeedEntity deleted = service.deleteProductFeed(ACCOUNT_ID, "user-1", feed.getCatalogId(), feed.getId());

        ArgumentCaptor<Map<String, Object>> payload = ArgumentCaptor.captor();
        verify(graphApiClient).post(eq("/feed-1"), eq("access-token"), payload.capture());
        verify(graphApiClient).get(eq("/feed-1"), eq("access-token"), any());
        verify(graphApiClient).delete("/feed-1", "access-token");
        assertThat(payload.getValue()).containsEntry("name", "Updated feed");
        assertThat(synced.getName()).isEqualTo("Synced feed");
        assertThat(synced.getFeedUrl()).isEqualTo("https://example.com/new.csv");
        assertThat(synced.getLastSyncedAt()).isNotNull();
        assertThat(deleted.getStatus()).isEqualTo(MetaOperationStatus.DELETED);
    }

    @Test
    void pollsProductFeedUploadsThroughMetaUploadsEdge() {
        setupCommonMocks();
        MetaProductFeedEntity feed = sentProductFeed(UUID.randomUUID());
        when(productFeedRepository.findByIdAndOwnerUserIdAndMetaAccountIdAndCatalogId(
                feed.getId(), "user-1", ACCOUNT_ID, feed.getCatalogId()))
                .thenReturn(Optional.of(feed));
        when(productFeedUploadRepository.findByOwnerUserIdAndMetaAccountIdAndMetaUploadId("user-1", ACCOUNT_ID, "upload-1"))
                .thenReturn(Optional.empty());
        when(graphApiClient.get(eq("/feed-1/uploads"), eq("access-token"), any()))
                .thenReturn("{\"data\":[{\"id\":\"upload-1\",\"status\":\"FINISHED\",\"num_rows_received\":10,\"num_rows_processed\":9,\"num_rows_invalid\":1,\"num_items_inserted\":5,\"num_items_updated\":4,\"num_items_deleted\":0,\"start_time\":\"2026-06-21T12:00:00+0000\",\"end_time\":\"2026-06-21T12:01:00+0000\"}]}");

        var uploads = service.pollProductFeedUploads(ACCOUNT_ID, "user-1", feed.getCatalogId(), feed.getId());

        ArgumentCaptor<Map<String, Object>> query = ArgumentCaptor.captor();
        verify(graphApiClient).get(eq("/feed-1/uploads"), eq("access-token"), query.capture());
        assertThat(query.getValue()).containsEntry("limit", "10");
        assertThat(uploads).hasSize(1);
        MetaProductFeedUploadEntity upload = uploads.getFirst();
        assertThat(upload.getMetaUploadId()).isEqualTo("upload-1");
        assertThat(upload.getUploadStatus()).isEqualTo("FINISHED");
        assertThat(upload.getRowsReceived()).isEqualTo(10);
        assertThat(upload.getRowsInvalid()).isEqualTo(1);
        assertThat(upload.getStatus()).isEqualTo(MetaOperationStatus.PROCESSED);
        assertThat(upload.getLastPolledAt()).isNotNull();
    }

    @Test
    void createsCatalogProductThroughCatalogProductsEdge() {
        setupCommonMocks();
        MetaCatalogEntity catalog = sentCatalog();
        when(catalogRepository.findByIdAndOwnerUserIdAndMetaAccountId(catalog.getId(), "user-1", ACCOUNT_ID))
                .thenReturn(Optional.of(catalog));
        when(graphApiClient.post(any(), any(), any())).thenReturn("{\"id\":\"product-1\"}");
        when(graphApiClient.idFrom("{\"id\":\"product-1\"}")).thenReturn("product-1");

        MetaCatalogProductEntity product = service.createProduct(ACCOUNT_ID, "user-1", catalog.getId(),
                productRequest());

        ArgumentCaptor<Map<String, Object>> payload = ArgumentCaptor.captor();
        verify(graphApiClient).post(eq("/catalog-1/products"), eq("access-token"), payload.capture());
        assertThat(payload.getValue())
                .containsEntry("retailer_id", "SKU-1")
                .containsEntry("availability", "in stock")
                .containsEntry("condition", "new")
                .containsEntry("currency", "PLN");
        assertThat(product.getMetaProductItemId()).isEqualTo("product-1");
        assertThat(product.getStatus()).isEqualTo(MetaOperationStatus.SENT);
    }

    @Test
    void updatesSyncsAndDeletesCatalogProduct() {
        setupCommonMocks();
        MetaCatalogProductEntity product = sentProduct(UUID.randomUUID());
        when(productRepository.findByIdAndOwnerUserIdAndMetaAccountIdAndCatalogId(
                product.getId(), "user-1", ACCOUNT_ID, product.getCatalogId()))
                .thenReturn(Optional.of(product));
        when(graphApiClient.post(any(), any(), any())).thenReturn("{\"success\":true}");
        when(graphApiClient.get(eq("/product-1"), eq("access-token"), any()))
                .thenReturn("{\"id\":\"product-1\",\"retailer_id\":\"SKU-2\",\"name\":\"Synced product\",\"availability\":\"in stock\",\"condition\":\"new\",\"price\":\"20.00\",\"currency\":\"PLN\",\"url\":\"https://example.com/p2\",\"image_url\":\"https://example.com/p2.jpg\",\"brand\":\"Brand 2\"}");
        when(graphApiClient.delete("/product-1", "access-token")).thenReturn("{\"success\":true}");

        service.updateProduct(ACCOUNT_ID, "user-1", product.getCatalogId(), product.getId(), updatedProductRequest());
        MetaCatalogProductEntity synced = service.syncProduct(ACCOUNT_ID, "user-1", product.getCatalogId(), product.getId());
        MetaCatalogProductEntity deleted = service.deleteProduct(ACCOUNT_ID, "user-1", product.getCatalogId(), product.getId());

        ArgumentCaptor<Map<String, Object>> payload = ArgumentCaptor.captor();
        verify(graphApiClient).post(eq("/product-1"), eq("access-token"), payload.capture());
        verify(graphApiClient).get(eq("/product-1"), eq("access-token"), any());
        verify(graphApiClient).delete("/product-1", "access-token");
        assertThat(payload.getValue())
                .containsEntry("retailer_id", "SKU-2")
                .containsEntry("name", "Updated Product");
        assertThat(synced.getRetailerId()).isEqualTo("SKU-2");
        assertThat(synced.getName()).isEqualTo("Synced product");
        assertThat(synced.getLastSyncedAt()).isNotNull();
        assertThat(deleted.getStatus()).isEqualTo(MetaOperationStatus.DELETED);
    }

    @Test
    void sendsCatalogProductBatchThroughCatalogBatchEdge() {
        setupCommonMocks();
        MetaCatalogEntity catalog = sentCatalog();
        when(catalogRepository.findByIdAndOwnerUserIdAndMetaAccountId(catalog.getId(), "user-1", ACCOUNT_ID))
                .thenReturn(Optional.of(catalog));
        when(graphApiClient.post(any(), any(), any())).thenReturn("{\"handles\":[\"batch-1\"]}");

        MetaCatalogProductBatchEntity batch = service.mutateProductsBatch(ACCOUNT_ID, "user-1", catalog.getId(),
                new MetaCatalogProductBatchRequest(List.of(
                        new MetaCatalogProductBatchItemRequest("CREATE", null, productRequest()),
                        new MetaCatalogProductBatchItemRequest("DELETE", "SKU-OLD", null)
                )));

        ArgumentCaptor<Map<String, Object>> payload = ArgumentCaptor.captor();
        verify(graphApiClient).post(eq("/catalog-1/batch"), eq("access-token"), payload.capture());
        JsonNode root = objectMapper.valueToTree(payload.getValue());
        assertThat(root.get("requests").size()).isEqualTo(2);
        assertThat(root.get("requests").get(0).get("method").asText()).isEqualTo("CREATE");
        assertThat(root.get("requests").get(0).get("retailer_id").asText()).isEqualTo("SKU-1");
        assertThat(root.get("requests").get(0).get("data").has("retailer_id")).isFalse();
        assertThat(root.get("requests").get(1).get("method").asText()).isEqualTo("DELETE");
        assertThat(root.get("requests").get(1).get("retailer_id").asText()).isEqualTo("SKU-OLD");
        assertThat(batch.getRequestCount()).isEqualTo(2);
        assertThat(batch.getStatus()).isEqualTo(MetaOperationStatus.SENT);
    }

    @Test
    void rejectsInvalidProductSetFilterAndFeedUrlBeforeCallingMeta() {
        setupCommonMocks();
        MetaCatalogEntity catalog = sentCatalog();
        when(catalogRepository.findByIdAndOwnerUserIdAndMetaAccountId(catalog.getId(), "user-1", ACCOUNT_ID))
                .thenReturn(Optional.of(catalog));

        assertThatThrownBy(() -> service.createProductSet(ACCOUNT_ID, "user-1", catalog.getId(),
                new MetaProductSetCreateRequest("Bad", "[]")))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("filterJson must be a JSON object");

        assertThatThrownBy(() -> service.createProductFeed(ACCOUNT_ID, "user-1", catalog.getId(),
                new MetaProductFeedCreateRequest("Bad", "/feed.csv", null)))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("feedUrl must be an absolute http/https URL");

        verify(graphApiClient, never()).post(any(), any(), any());
    }

    @Test
    void rejectsInvalidCatalogProductBeforeCallingMeta() {
        setupCommonMocks();
        MetaCatalogEntity catalog = sentCatalog();
        when(catalogRepository.findByIdAndOwnerUserIdAndMetaAccountId(catalog.getId(), "user-1", ACCOUNT_ID))
                .thenReturn(Optional.of(catalog));

        assertThatThrownBy(() -> service.createProduct(ACCOUNT_ID, "user-1", catalog.getId(),
                new MetaCatalogProductCreateRequest(
                        "SKU-1",
                        "Product",
                        "Description",
                        "available",
                        "new",
                        "10.00",
                        "PLN",
                        "https://example.com/p",
                        "https://example.com/p.jpg",
                        "Brand"
                )))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("availability must be one of Meta catalog availability values");

        verify(graphApiClient, never()).post(any(), any(), any());
    }

    private void setupCommonMocks() {
        when(accountService.getForRemoteCall(ACCOUNT_ID, "user-1")).thenReturn(account());
        when(accountService.get(ACCOUNT_ID, "user-1")).thenReturn(account());
        when(encryptionService.decrypt("encrypted-token")).thenReturn("access-token");
        when(catalogRepository.save(any(MetaCatalogEntity.class))).thenAnswer(invocation -> invocation.getArgument(0));
        when(productSetRepository.save(any(MetaProductSetEntity.class))).thenAnswer(invocation -> invocation.getArgument(0));
        when(productFeedRepository.save(any(MetaProductFeedEntity.class))).thenAnswer(invocation -> invocation.getArgument(0));
        when(productFeedUploadRepository.save(any(MetaProductFeedUploadEntity.class))).thenAnswer(invocation -> invocation.getArgument(0));
        when(productBatchRepository.save(any(MetaCatalogProductBatchEntity.class))).thenAnswer(invocation -> invocation.getArgument(0));
        when(productRepository.save(any(MetaCatalogProductEntity.class))).thenAnswer(invocation -> invocation.getArgument(0));
    }

    private static MetaCatalogEntity sentCatalog() {
        MetaCatalogEntity catalog = MetaCatalogEntity.pending(
                "user-1",
                ACCOUNT_ID,
                "business-1",
                "Main Catalog",
                "COMMERCE",
                "{}"
        );
        catalog.sent("catalog-1", "{\"id\":\"catalog-1\"}");
        return catalog;
    }

    private static MetaCatalogProductCreateRequest productRequest() {
        return new MetaCatalogProductCreateRequest(
                "SKU-1",
                "Product",
                "Description",
                "IN_STOCK",
                "NEW",
                "10.00",
                "pln",
                "https://example.com/p",
                "https://example.com/p.jpg",
                "Brand"
        );
    }

    private static MetaCatalogProductCreateRequest updatedProductRequest() {
        return new MetaCatalogProductCreateRequest(
                "SKU-2",
                "Updated Product",
                "Updated description",
                "IN_STOCK",
                "NEW",
                "20.00",
                "PLN",
                "https://example.com/p2",
                "https://example.com/p2.jpg",
                "Brand 2"
        );
    }

    private static MetaProductSetEntity sentProductSet(UUID catalogId) {
        MetaProductSetEntity productSet = MetaProductSetEntity.pending(
                "user-1",
                ACCOUNT_ID,
                catalogId,
                "catalog-1",
                "All products",
                "{}",
                "{}"
        );
        productSet.sent("set-1", "{\"id\":\"set-1\"}");
        return productSet;
    }

    private static MetaProductFeedEntity sentProductFeed(UUID catalogId) {
        MetaProductFeedEntity feed = MetaProductFeedEntity.pending(
                "user-1",
                ACCOUNT_ID,
                catalogId,
                "catalog-1",
                "Daily feed",
                "https://example.com/feed.csv",
                null,
                "{}"
        );
        feed.sent("feed-1", "{\"id\":\"feed-1\"}");
        return feed;
    }

    private static MetaCatalogProductEntity sentProduct(UUID catalogId) {
        MetaCatalogProductEntity product = MetaCatalogProductEntity.pending(
                MetaCatalogProductEntity.MetaCatalogProductCreation.builder()
                        .ownerUserId("user-1")
                        .metaAccountId(ACCOUNT_ID)
                        .catalogId(catalogId)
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

    private static MetaAccountEntity account() {
        return MetaAccountEntity.create(MetaAccountEntity.MetaAccountCreation.builder()
                .ownerUserId("user-1")
                .name("Sandbox")
                .metaAccountId("act_123")
                .businessId("business-1")
                .encryptedAccessToken("encrypted-token")
                .build());
    }
}
