package dev.aidropshipping.metaadsexchange.meta.application;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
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

import java.math.BigDecimal;
import java.net.URI;
import java.net.URISyntaxException;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

@Service
@RequiredArgsConstructor
public class MetaCatalogService {

    private static final Set<String> AVAILABILITY_VALUES = Set.of(
            "in stock",
            "out of stock",
            "preorder",
            "available for order",
            "discontinued"
    );
    private static final Set<String> CONDITION_VALUES = Set.of("new", "refurbished", "used");

    private final MetaAccountService accountService;
    private final MetaTokenEncryptionService encryptionService;
    private final MetaCatalogRepository catalogRepository;
    private final MetaProductSetRepository productSetRepository;
    private final MetaProductFeedRepository productFeedRepository;
    private final MetaProductFeedUploadRepository productFeedUploadRepository;
    private final MetaCatalogProductBatchRepository productBatchRepository;
    private final MetaCatalogProductRepository productRepository;
    private final MetaGraphApiClient graphApiClient;
    private final ObjectMapper objectMapper;

    @Transactional(readOnly = true)
    public List<MetaCatalogEntity> listCatalogs(UUID accountId, String ownerUserId) {
        accountService.get(accountId, ownerUserId);
        return catalogRepository.findAllByOwnerUserIdAndMetaAccountIdOrderByCreatedAtDesc(ownerUserId, accountId);
    }

    @Transactional(readOnly = true)
    public List<MetaProductSetEntity> listProductSets(UUID accountId, String ownerUserId, UUID catalogId) {
        accountService.get(accountId, ownerUserId);
        catalog(accountId, ownerUserId, catalogId);
        return productSetRepository.findAllByOwnerUserIdAndMetaAccountIdAndCatalogIdOrderByCreatedAtDesc(
                ownerUserId,
                accountId,
                catalogId
        );
    }

    @Transactional(readOnly = true)
    public List<MetaProductFeedEntity> listProductFeeds(UUID accountId, String ownerUserId, UUID catalogId) {
        accountService.get(accountId, ownerUserId);
        catalog(accountId, ownerUserId, catalogId);
        return productFeedRepository.findAllByOwnerUserIdAndMetaAccountIdAndCatalogIdOrderByCreatedAtDesc(
                ownerUserId,
                accountId,
                catalogId
        );
    }

    @Transactional(readOnly = true)
    public List<MetaProductFeedUploadEntity> listProductFeedUploads(UUID accountId, String ownerUserId, UUID catalogId,
                                                                    UUID feedId) {
        accountService.get(accountId, ownerUserId);
        sentProductFeed(accountId, ownerUserId, catalogId, feedId);
        return productFeedUploadRepository.findAllByOwnerUserIdAndMetaAccountIdAndProductFeedIdOrderByCreatedAtDesc(
                ownerUserId,
                accountId,
                feedId
        );
    }

    @Transactional(readOnly = true)
    public List<MetaCatalogProductEntity> listProducts(UUID accountId, String ownerUserId, UUID catalogId) {
        accountService.get(accountId, ownerUserId);
        catalog(accountId, ownerUserId, catalogId);
        return productRepository.findAllByOwnerUserIdAndMetaAccountIdAndCatalogIdOrderByCreatedAtDesc(
                ownerUserId,
                accountId,
                catalogId
        );
    }

    @Transactional(readOnly = true)
    public List<MetaCatalogProductBatchEntity> listProductBatches(UUID accountId, String ownerUserId, UUID catalogId) {
        accountService.get(accountId, ownerUserId);
        catalog(accountId, ownerUserId, catalogId);
        return productBatchRepository.findAllByOwnerUserIdAndMetaAccountIdAndCatalogIdOrderByCreatedAtDesc(
                ownerUserId,
                accountId,
                catalogId
        );
    }

    @Transactional
    public MetaCatalogEntity createCatalog(UUID accountId, String ownerUserId, MetaCatalogCreateRequest request) {
        if (request == null) {
            throw new IllegalArgumentException("request is required");
        }
        MetaAccountEntity account = accountService.getForRemoteCall(accountId, ownerUserId);
        String businessId = firstText(request.businessId(), account.getBusinessId(), "businessId");
        String name = requireText(request.name(), "name");
        String vertical = normalizedOptional(request.vertical());
        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("name", name);
        putIfText(payload, "vertical", vertical);

        MetaCatalogEntity catalog = catalogRepository.save(MetaCatalogEntity.pending(
                ownerUserId,
                accountId,
                businessId,
                name,
                vertical,
                toJson(payload)
        ));
        try {
            String response = graphApiClient.post(
                    account,
                    "catalog.create",
                    "/" + businessId + "/owned_product_catalogs",
                    encryptionService.decrypt(account.getEncryptedAccessToken()),
                    payload
            );
            catalog.sent(graphApiClient.idFrom(response), response);
        } catch (RuntimeException exception) {
            catalog.failed(exception.getMessage());
        }
        return catalogRepository.save(catalog);
    }

    @Transactional
    public MetaCatalogEntity updateCatalog(UUID accountId, String ownerUserId, UUID catalogId, MetaCatalogUpdateRequest request) {
        if (request == null) {
            throw new IllegalArgumentException("request is required");
        }
        MetaAccountEntity account = accountService.getForRemoteCall(accountId, ownerUserId);
        MetaCatalogEntity catalog = sentCatalog(accountId, ownerUserId, catalogId);
        if (catalog.getStatus() == dev.aidropshipping.metaadsexchange.meta.persistence.MetaOperationStatus.DELETED) {
            throw new IllegalArgumentException("catalog is deleted");
        }
        Map<String, Object> payload = catalogUpdatePayload(request);
        if (payload.isEmpty()) {
            throw new IllegalArgumentException("at least one update field is required");
        }
        catalog.updateRequested(
                (String) payload.getOrDefault("name", catalog.getName()),
                (String) payload.getOrDefault("vertical", catalog.getVertical()),
                toJson(payload)
        );
        try {
            String response = graphApiClient.post(
                    account,
                    "catalog.update",
                    "/" + catalog.getMetaCatalogId(),
                    encryptionService.decrypt(account.getEncryptedAccessToken()),
                    payload
            );
            catalog.updated(response);
        } catch (RuntimeException exception) {
            catalog.failed(exception.getMessage());
        }
        return catalogRepository.save(catalog);
    }

    @Transactional
    public MetaCatalogEntity syncCatalog(UUID accountId, String ownerUserId, UUID catalogId) {
        MetaAccountEntity account = accountService.getForRemoteCall(accountId, ownerUserId);
        MetaCatalogEntity catalog = sentCatalog(accountId, ownerUserId, catalogId);
        try {
            String response = graphApiClient.get(
                    account,
                    "catalog.sync",
                    "/" + catalog.getMetaCatalogId(),
                    encryptionService.decrypt(account.getEncryptedAccessToken()),
                    Map.of("fields", "id,name,vertical")
            );
            JsonNode node = objectMapper.readTree(response);
            catalog.synced(text(node.get("name")), text(node.get("vertical")), response);
        } catch (Exception exception) {
            catalog.failed(exception.getMessage());
        }
        return catalogRepository.save(catalog);
    }

    @Transactional
    public MetaCatalogEntity deleteCatalog(UUID accountId, String ownerUserId, UUID catalogId) {
        MetaAccountEntity account = accountService.getForRemoteCall(accountId, ownerUserId);
        MetaCatalogEntity catalog = sentCatalog(accountId, ownerUserId, catalogId);
        try {
            String response = graphApiClient.delete(
                    account,
                    "catalog.delete",
                    "/" + catalog.getMetaCatalogId(),
                    encryptionService.decrypt(account.getEncryptedAccessToken())
            );
            catalog.deleted(response);
        } catch (RuntimeException exception) {
            catalog.failed(exception.getMessage());
        }
        return catalogRepository.save(catalog);
    }

    @Transactional
    public MetaProductSetEntity createProductSet(UUID accountId, String ownerUserId, UUID catalogId,
                                                 MetaProductSetCreateRequest request) {
        if (request == null) {
            throw new IllegalArgumentException("request is required");
        }
        MetaAccountEntity account = accountService.getForRemoteCall(accountId, ownerUserId);
        MetaCatalogEntity catalog = sentCatalog(accountId, ownerUserId, catalogId);
        String name = requireText(request.name(), "name");
        JsonNode filter = jsonObject(request.filterJson(), "filterJson");
        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("name", name);
        payload.put("filter", filter);

        MetaProductSetEntity productSet = productSetRepository.save(MetaProductSetEntity.pending(
                ownerUserId,
                accountId,
                catalog.getId(),
                catalog.getMetaCatalogId(),
                name,
                toJson(filter),
                toJson(payload)
        ));
        try {
            String response = graphApiClient.post(
                    account,
                    "catalog.product-set.create",
                    "/" + catalog.getMetaCatalogId() + "/product_sets",
                    encryptionService.decrypt(account.getEncryptedAccessToken()),
                    payload
            );
            productSet.sent(graphApiClient.idFrom(response), response);
        } catch (RuntimeException exception) {
            productSet.failed(exception.getMessage());
        }
        return productSetRepository.save(productSet);
    }

    @Transactional
    public MetaProductSetEntity updateProductSet(UUID accountId, String ownerUserId, UUID catalogId, UUID productSetId,
                                                 MetaProductSetCreateRequest request) {
        if (request == null) {
            throw new IllegalArgumentException("request is required");
        }
        MetaAccountEntity account = accountService.getForRemoteCall(accountId, ownerUserId);
        MetaProductSetEntity productSet = sentProductSet(accountId, ownerUserId, catalogId, productSetId);
        rejectDeleted(productSet.getStatus(), "product set");
        String name = requireText(request.name(), "name");
        JsonNode filter = jsonObject(request.filterJson(), "filterJson");
        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("name", name);
        payload.put("filter", filter);
        productSet.updateRequested(name, toJson(filter), toJson(payload));
        try {
            String response = graphApiClient.post(
                    account,
                    "catalog.product-set.update",
                    "/" + productSet.getMetaProductSetId(),
                    encryptionService.decrypt(account.getEncryptedAccessToken()),
                    payload
            );
            productSet.updated(response);
        } catch (RuntimeException exception) {
            productSet.failed(exception.getMessage());
        }
        return productSetRepository.save(productSet);
    }

    @Transactional
    public MetaProductSetEntity syncProductSet(UUID accountId, String ownerUserId, UUID catalogId, UUID productSetId) {
        MetaAccountEntity account = accountService.getForRemoteCall(accountId, ownerUserId);
        MetaProductSetEntity productSet = sentProductSet(accountId, ownerUserId, catalogId, productSetId);
        rejectDeleted(productSet.getStatus(), "product set");
        try {
            String response = graphApiClient.get(
                    account,
                    "catalog.product-set.sync",
                    "/" + productSet.getMetaProductSetId(),
                    encryptionService.decrypt(account.getEncryptedAccessToken()),
                    Map.of("fields", "id,name,filter")
            );
            JsonNode node = objectMapper.readTree(response);
            productSet.synced(text(node.get("name")), node.has("filter") ? toJson(node.get("filter")) : null, response);
        } catch (Exception exception) {
            productSet.failed(exception.getMessage());
        }
        return productSetRepository.save(productSet);
    }

    @Transactional
    public MetaProductSetEntity deleteProductSet(UUID accountId, String ownerUserId, UUID catalogId, UUID productSetId) {
        MetaAccountEntity account = accountService.getForRemoteCall(accountId, ownerUserId);
        MetaProductSetEntity productSet = sentProductSet(accountId, ownerUserId, catalogId, productSetId);
        if (productSet.getStatus() == MetaOperationStatus.DELETED) {
            return productSet;
        }
        try {
            String response = graphApiClient.delete(
                    account,
                    "catalog.product-set.delete",
                    "/" + productSet.getMetaProductSetId(),
                    encryptionService.decrypt(account.getEncryptedAccessToken())
            );
            productSet.deleted(response);
        } catch (RuntimeException exception) {
            productSet.failed(exception.getMessage());
        }
        return productSetRepository.save(productSet);
    }

    @Transactional
    public MetaProductFeedEntity createProductFeed(UUID accountId, String ownerUserId, UUID catalogId,
                                                   MetaProductFeedCreateRequest request) {
        if (request == null) {
            throw new IllegalArgumentException("request is required");
        }
        MetaAccountEntity account = accountService.getForRemoteCall(accountId, ownerUserId);
        MetaCatalogEntity catalog = sentCatalog(accountId, ownerUserId, catalogId);
        String name = requireText(request.name(), "name");
        String feedUrl = absoluteUrl(request.feedUrl(), "feedUrl");
        JsonNode schedule = hasText(request.scheduleJson()) ? jsonObject(request.scheduleJson(), "scheduleJson") : null;

        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("name", name);
        payload.put("url", feedUrl);
        if (schedule != null) {
            payload.put("schedule", schedule);
        }

        MetaProductFeedEntity feed = productFeedRepository.save(MetaProductFeedEntity.pending(
                ownerUserId,
                accountId,
                catalog.getId(),
                catalog.getMetaCatalogId(),
                name,
                feedUrl,
                schedule != null ? toJson(schedule) : null,
                toJson(payload)
        ));
        try {
            String response = graphApiClient.post(
                    account,
                    "catalog.product-feed.create",
                    "/" + catalog.getMetaCatalogId() + "/product_feeds",
                    encryptionService.decrypt(account.getEncryptedAccessToken()),
                    payload
            );
            feed.sent(graphApiClient.idFrom(response), response);
        } catch (RuntimeException exception) {
            feed.failed(exception.getMessage());
        }
        return productFeedRepository.save(feed);
    }

    @Transactional
    public MetaProductFeedEntity updateProductFeed(UUID accountId, String ownerUserId, UUID catalogId, UUID feedId,
                                                   MetaProductFeedCreateRequest request) {
        if (request == null) {
            throw new IllegalArgumentException("request is required");
        }
        MetaAccountEntity account = accountService.getForRemoteCall(accountId, ownerUserId);
        MetaProductFeedEntity feed = sentProductFeed(accountId, ownerUserId, catalogId, feedId);
        rejectDeleted(feed.getStatus(), "product feed");
        String name = requireText(request.name(), "name");
        String feedUrl = absoluteUrl(request.feedUrl(), "feedUrl");
        JsonNode schedule = hasText(request.scheduleJson()) ? jsonObject(request.scheduleJson(), "scheduleJson") : null;
        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("name", name);
        payload.put("url", feedUrl);
        if (schedule != null) {
            payload.put("schedule", schedule);
        }
        feed.updateRequested(name, feedUrl, schedule != null ? toJson(schedule) : null, toJson(payload));
        try {
            String response = graphApiClient.post(
                    account,
                    "catalog.product-feed.update",
                    "/" + feed.getMetaProductFeedId(),
                    encryptionService.decrypt(account.getEncryptedAccessToken()),
                    payload
            );
            feed.updated(response);
        } catch (RuntimeException exception) {
            feed.failed(exception.getMessage());
        }
        return productFeedRepository.save(feed);
    }

    @Transactional
    public MetaProductFeedEntity syncProductFeed(UUID accountId, String ownerUserId, UUID catalogId, UUID feedId) {
        MetaAccountEntity account = accountService.getForRemoteCall(accountId, ownerUserId);
        MetaProductFeedEntity feed = sentProductFeed(accountId, ownerUserId, catalogId, feedId);
        rejectDeleted(feed.getStatus(), "product feed");
        try {
            String response = graphApiClient.get(
                    account,
                    "catalog.product-feed.sync",
                    "/" + feed.getMetaProductFeedId(),
                    encryptionService.decrypt(account.getEncryptedAccessToken()),
                    Map.of("fields", "id,name,url,schedule")
            );
            JsonNode node = objectMapper.readTree(response);
            feed.synced(text(node.get("name")), text(node.get("url")), node.has("schedule") ? toJson(node.get("schedule")) : null, response);
        } catch (Exception exception) {
            feed.failed(exception.getMessage());
        }
        return productFeedRepository.save(feed);
    }

    @Transactional
    public MetaProductFeedEntity deleteProductFeed(UUID accountId, String ownerUserId, UUID catalogId, UUID feedId) {
        MetaAccountEntity account = accountService.getForRemoteCall(accountId, ownerUserId);
        MetaProductFeedEntity feed = sentProductFeed(accountId, ownerUserId, catalogId, feedId);
        if (feed.getStatus() == MetaOperationStatus.DELETED) {
            return feed;
        }
        try {
            String response = graphApiClient.delete(
                    account,
                    "catalog.product-feed.delete",
                    "/" + feed.getMetaProductFeedId(),
                    encryptionService.decrypt(account.getEncryptedAccessToken())
            );
            feed.deleted(response);
        } catch (RuntimeException exception) {
            feed.failed(exception.getMessage());
        }
        return productFeedRepository.save(feed);
    }

    @Transactional
    public List<MetaProductFeedUploadEntity> pollProductFeedUploads(UUID accountId, String ownerUserId, UUID catalogId,
                                                                    UUID feedId) {
        MetaAccountEntity account = accountService.getForRemoteCall(accountId, ownerUserId);
        MetaProductFeedEntity feed = sentProductFeed(accountId, ownerUserId, catalogId, feedId);
        rejectDeleted(feed.getStatus(), "product feed");
        try {
            String response = graphApiClient.get(
                    account,
                    "catalog.product-feed.uploads.poll",
                    "/" + feed.getMetaProductFeedId() + "/uploads",
                    encryptionService.decrypt(account.getEncryptedAccessToken()),
                    Map.of(
                            "fields",
                            "id,status,start_time,end_time,num_rows_received,num_rows_processed,num_rows_invalid,num_items_inserted,num_items_updated,num_items_deleted",
                            "limit",
                            "10"
                    )
            );
            JsonNode root = objectMapper.readTree(response);
            JsonNode data = root.has("data") && root.get("data").isArray() ? root.get("data") : objectMapper.createArrayNode().add(root);
            List<MetaProductFeedUploadEntity> uploads = new java.util.ArrayList<>();
            for (JsonNode uploadNode : data) {
                String uploadId = text(uploadNode.get("id"));
                if (!hasText(uploadId)) {
                    continue;
                }
                MetaProductFeedUploadEntity upload = productFeedUploadRepository
                        .findByOwnerUserIdAndMetaAccountIdAndMetaUploadId(ownerUserId, accountId, uploadId)
                        .orElseGet(() -> MetaProductFeedUploadEntity.create(feed, uploadId));
                upload.polled(MetaProductFeedUploadEntity.MetaProductFeedUploadPoll.builder()
                        .uploadStatus(text(uploadNode.get("status")))
                        .rowsReceived(longValue(uploadNode.get("num_rows_received")))
                        .rowsProcessed(longValue(uploadNode.get("num_rows_processed")))
                        .rowsInvalid(longValue(uploadNode.get("num_rows_invalid")))
                        .itemsInserted(longValue(uploadNode.get("num_items_inserted")))
                        .itemsUpdated(longValue(uploadNode.get("num_items_updated")))
                        .itemsDeleted(longValue(uploadNode.get("num_items_deleted")))
                        .startedAtText(text(uploadNode.get("start_time")))
                        .endedAtText(text(uploadNode.get("end_time")))
                        .responsePayload(toJson(uploadNode))
                        .build());
                uploads.add(productFeedUploadRepository.save(upload));
            }
            return uploads;
        } catch (Exception exception) {
            MetaProductFeedUploadEntity upload = MetaProductFeedUploadEntity.create(feed, "poll-failed-" + UUID.randomUUID());
            upload.failed(exception.getMessage());
            return List.of(productFeedUploadRepository.save(upload));
        }
    }

    @Transactional
    public MetaCatalogProductEntity createProduct(UUID accountId, String ownerUserId, UUID catalogId,
                                                  MetaCatalogProductCreateRequest request) {
        if (request == null) {
            throw new IllegalArgumentException("request is required");
        }
        MetaAccountEntity account = accountService.getForRemoteCall(accountId, ownerUserId);
        MetaCatalogEntity catalog = sentCatalog(accountId, ownerUserId, catalogId);
        String retailerId = requireText(request.retailerId(), "retailerId");
        String name = requireText(request.name(), "name");
        String availability = availability(request.availability());
        String condition = condition(request.condition());
        String price = price(request.price());
        String currency = currency(request.currency());
        String url = absoluteUrl(request.url(), "url");
        String imageUrl = absoluteUrl(request.imageUrl(), "imageUrl");

        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("retailer_id", retailerId);
        payload.put("name", name);
        putIfText(payload, "description", request.description());
        payload.put("availability", availability);
        payload.put("condition", condition);
        payload.put("price", price);
        payload.put("currency", currency);
        payload.put("url", url);
        payload.put("image_url", imageUrl);
        putIfText(payload, "brand", request.brand());

        MetaCatalogProductEntity product = productRepository.save(MetaCatalogProductEntity.pending(
                MetaCatalogProductEntity.MetaCatalogProductCreation.builder()
                        .ownerUserId(ownerUserId)
                        .metaAccountId(accountId)
                        .catalogId(catalog.getId())
                        .metaCatalogId(catalog.getMetaCatalogId())
                        .retailerId(retailerId)
                        .name(name)
                        .availability(availability)
                        .condition(condition)
                        .price(price)
                        .currency(currency)
                        .url(url)
                        .imageUrl(imageUrl)
                        .brand(normalizedText(request.brand()))
                        .requestPayload(toJson(payload))
                        .build()
        ));
        try {
            String response = graphApiClient.post(
                    account,
                    "catalog.product.create",
                    "/" + catalog.getMetaCatalogId() + "/products",
                    encryptionService.decrypt(account.getEncryptedAccessToken()),
                    payload
            );
            product.sent(graphApiClient.idFrom(response), response);
        } catch (RuntimeException exception) {
            product.failed(exception.getMessage());
        }
        return productRepository.save(product);
    }

    @Transactional
    public MetaCatalogProductEntity updateProduct(UUID accountId, String ownerUserId, UUID catalogId, UUID productId,
                                                  MetaCatalogProductCreateRequest request) {
        if (request == null) {
            throw new IllegalArgumentException("request is required");
        }
        MetaAccountEntity account = accountService.getForRemoteCall(accountId, ownerUserId);
        MetaCatalogProductEntity product = sentProduct(accountId, ownerUserId, catalogId, productId);
        rejectDeleted(product.getStatus(), "catalog product");
        ProductPayload payload = productPayload(request);
        product.updateRequested(MetaCatalogProductEntity.MetaCatalogProductUpdate.builder()
                .retailerId(payload.retailerId())
                .name(payload.name())
                .availability(payload.availability())
                .condition(payload.condition())
                .price(payload.price())
                .currency(payload.currency())
                .url(payload.url())
                .imageUrl(payload.imageUrl())
                .brand(payload.brand())
                .requestPayload(toJson(payload.payload()))
                .build());
        try {
            String response = graphApiClient.post(
                    account,
                    "catalog.product.update",
                    "/" + product.getMetaProductItemId(),
                    encryptionService.decrypt(account.getEncryptedAccessToken()),
                    payload.payload()
            );
            product.updated(response);
        } catch (RuntimeException exception) {
            product.failed(exception.getMessage());
        }
        return productRepository.save(product);
    }

    @Transactional
    public MetaCatalogProductEntity syncProduct(UUID accountId, String ownerUserId, UUID catalogId, UUID productId) {
        MetaAccountEntity account = accountService.getForRemoteCall(accountId, ownerUserId);
        MetaCatalogProductEntity product = sentProduct(accountId, ownerUserId, catalogId, productId);
        rejectDeleted(product.getStatus(), "catalog product");
        try {
            String response = graphApiClient.get(
                    account,
                    "catalog.product.sync",
                    "/" + product.getMetaProductItemId(),
                    encryptionService.decrypt(account.getEncryptedAccessToken()),
                    Map.of("fields", "id,retailer_id,name,availability,condition,price,currency,url,image_url,brand")
            );
            JsonNode node = objectMapper.readTree(response);
            product.synced(MetaCatalogProductEntity.MetaCatalogProductSync.builder()
                    .retailerId(text(node.get("retailer_id")))
                    .name(text(node.get("name")))
                    .availability(text(node.get("availability")))
                    .condition(text(node.get("condition")))
                    .price(text(node.get("price")))
                    .currency(text(node.get("currency")))
                    .url(text(node.get("url")))
                    .imageUrl(text(node.get("image_url")))
                    .brand(text(node.get("brand")))
                    .responsePayload(response)
                    .build());
        } catch (Exception exception) {
            product.failed(exception.getMessage());
        }
        return productRepository.save(product);
    }

    @Transactional
    public MetaCatalogProductEntity deleteProduct(UUID accountId, String ownerUserId, UUID catalogId, UUID productId) {
        MetaAccountEntity account = accountService.getForRemoteCall(accountId, ownerUserId);
        MetaCatalogProductEntity product = sentProduct(accountId, ownerUserId, catalogId, productId);
        if (product.getStatus() == MetaOperationStatus.DELETED) {
            return product;
        }
        try {
            String response = graphApiClient.delete(
                    account,
                    "catalog.product.delete",
                    "/" + product.getMetaProductItemId(),
                    encryptionService.decrypt(account.getEncryptedAccessToken())
            );
            product.deleted(response);
        } catch (RuntimeException exception) {
            product.failed(exception.getMessage());
        }
        return productRepository.save(product);
    }

    @Transactional
    public MetaCatalogProductBatchEntity mutateProductsBatch(UUID accountId, String ownerUserId, UUID catalogId,
                                                             MetaCatalogProductBatchRequest request) {
        if (request == null || request.requests() == null || request.requests().isEmpty()) {
            throw new IllegalArgumentException("requests are required");
        }
        if (request.requests().size() > 5000) {
            throw new IllegalArgumentException("requests batch cannot exceed 5000 items");
        }
        MetaAccountEntity account = accountService.getForRemoteCall(accountId, ownerUserId);
        MetaCatalogEntity catalog = sentCatalog(accountId, ownerUserId, catalogId);
        rejectDeleted(catalog.getStatus(), "catalog");
        List<Map<String, Object>> batchRequests = request.requests().stream()
                .map(this::catalogBatchRequest)
                .toList();
        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("requests", batchRequests);
        MetaCatalogProductBatchEntity batch = productBatchRepository.save(MetaCatalogProductBatchEntity.pending(
                ownerUserId,
                accountId,
                catalog.getId(),
                catalog.getMetaCatalogId(),
                batchRequests.size(),
                toJson(payload)
        ));
        try {
            String response = graphApiClient.post(
                    account,
                    "catalog.product.batch",
                    "/" + catalog.getMetaCatalogId() + "/batch",
                    encryptionService.decrypt(account.getEncryptedAccessToken()),
                    payload
            );
            batch.sent(response);
        } catch (RuntimeException exception) {
            batch.failed(exception.getMessage());
        }
        return productBatchRepository.save(batch);
    }

    private MetaProductSetEntity sentProductSet(UUID accountId, String ownerUserId, UUID catalogId, UUID productSetId) {
        if (productSetId == null) {
            throw new IllegalArgumentException("productSetId is required");
        }
        MetaProductSetEntity productSet = productSetRepository
                .findByIdAndOwnerUserIdAndMetaAccountIdAndCatalogId(productSetId, ownerUserId, accountId, catalogId)
                .orElseThrow(() -> new MetaResourceNotFoundException("Meta product set not found: " + productSetId));
        if (!hasText(productSet.getMetaProductSetId())) {
            throw new IllegalStateException("product set must be created in Meta before lifecycle operations");
        }
        return productSet;
    }

    private MetaProductFeedEntity sentProductFeed(UUID accountId, String ownerUserId, UUID catalogId, UUID feedId) {
        if (feedId == null) {
            throw new IllegalArgumentException("feedId is required");
        }
        MetaProductFeedEntity feed = productFeedRepository
                .findByIdAndOwnerUserIdAndMetaAccountIdAndCatalogId(feedId, ownerUserId, accountId, catalogId)
                .orElseThrow(() -> new MetaResourceNotFoundException("Meta product feed not found: " + feedId));
        if (!hasText(feed.getMetaProductFeedId())) {
            throw new IllegalStateException("product feed must be created in Meta before lifecycle operations");
        }
        return feed;
    }

    private MetaCatalogProductEntity sentProduct(UUID accountId, String ownerUserId, UUID catalogId, UUID productId) {
        if (productId == null) {
            throw new IllegalArgumentException("productId is required");
        }
        MetaCatalogProductEntity product = productRepository
                .findByIdAndOwnerUserIdAndMetaAccountIdAndCatalogId(productId, ownerUserId, accountId, catalogId)
                .orElseThrow(() -> new MetaResourceNotFoundException("Meta catalog product not found: " + productId));
        if (!hasText(product.getMetaProductItemId())) {
            throw new IllegalStateException("catalog product must be created in Meta before lifecycle operations");
        }
        return product;
    }

    private ProductPayload productPayload(MetaCatalogProductCreateRequest request) {
        String retailerId = requireText(request.retailerId(), "retailerId");
        String name = requireText(request.name(), "name");
        String availability = availability(request.availability());
        String condition = condition(request.condition());
        String price = price(request.price());
        String currency = currency(request.currency());
        String url = absoluteUrl(request.url(), "url");
        String imageUrl = absoluteUrl(request.imageUrl(), "imageUrl");
        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("retailer_id", retailerId);
        payload.put("name", name);
        putIfText(payload, "description", request.description());
        payload.put("availability", availability);
        payload.put("condition", condition);
        payload.put("price", price);
        payload.put("currency", currency);
        payload.put("url", url);
        payload.put("image_url", imageUrl);
        putIfText(payload, "brand", request.brand());
        return new ProductPayload(
                retailerId,
                name,
                availability,
                condition,
                price,
                currency,
                url,
                imageUrl,
                normalizedText(request.brand()),
                payload
        );
    }

    private Map<String, Object> catalogBatchRequest(MetaCatalogProductBatchItemRequest item) {
        if (item == null) {
            throw new IllegalArgumentException("batch item is required");
        }
        String operation = requireText(item.operation(), "operation").toUpperCase(Locale.ROOT);
        if (!Set.of("CREATE", "UPDATE", "DELETE").contains(operation)) {
            throw new IllegalArgumentException("operation must be CREATE, UPDATE or DELETE");
        }
        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("method", operation);
        if ("DELETE".equals(operation)) {
            payload.put("retailer_id", requireText(item.retailerId(), "retailerId"));
            return payload;
        }
        if (item.product() == null) {
            throw new IllegalArgumentException("product is required for CREATE and UPDATE operations");
        }
        ProductPayload product = productPayload(item.product());
        payload.put("retailer_id", product.retailerId());
        Map<String, Object> data = new LinkedHashMap<>(product.payload());
        data.remove("retailer_id");
        payload.put("data", data);
        return payload;
    }

    private static void rejectDeleted(MetaOperationStatus status, String resourceName) {
        if (status == MetaOperationStatus.DELETED) {
            throw new IllegalArgumentException(resourceName + " is deleted");
        }
    }

    private record ProductPayload(
            String retailerId,
            String name,
            String availability,
            String condition,
            String price,
            String currency,
            String url,
            String imageUrl,
            String brand,
            Map<String, Object> payload
    ) {
    }

    private MetaCatalogEntity sentCatalog(UUID accountId, String ownerUserId, UUID catalogId) {
        MetaCatalogEntity catalog = catalog(accountId, ownerUserId, catalogId);
        if (!hasText(catalog.getMetaCatalogId())) {
            throw new IllegalStateException("catalog must be created in Meta before adding product resources");
        }
        return catalog;
    }

    private Map<String, Object> catalogUpdatePayload(MetaCatalogUpdateRequest request) {
        Map<String, Object> payload = new LinkedHashMap<>();
        if (hasText(request.name())) {
            payload.put("name", request.name().trim());
        }
        if (hasText(request.vertical())) {
            payload.put("vertical", normalizedOptional(request.vertical()));
        }
        return payload;
    }

    private MetaCatalogEntity catalog(UUID accountId, String ownerUserId, UUID catalogId) {
        if (catalogId == null) {
            throw new IllegalArgumentException("catalogId is required");
        }
        return catalogRepository.findByIdAndOwnerUserIdAndMetaAccountId(catalogId, ownerUserId, accountId)
                .orElseThrow(() -> new MetaResourceNotFoundException("Meta catalog not found: " + catalogId));
    }

    private String toJson(Object value) {
        try {
            return objectMapper.writeValueAsString(value);
        } catch (JsonProcessingException exception) {
            return "{}";
        }
    }

    private JsonNode jsonObject(String value, String fieldName) {
        String json = requireText(value, fieldName);
        try {
            JsonNode node = objectMapper.readTree(json);
            if (!node.isObject()) {
                throw new IllegalArgumentException(fieldName + " must be a JSON object");
            }
            return node;
        } catch (JsonProcessingException exception) {
            throw new IllegalArgumentException(fieldName + " must be valid JSON", exception);
        }
    }

    private static String text(JsonNode node) {
        return node != null && !node.isNull() ? node.asText() : null;
    }

    private static Long longValue(JsonNode node) {
        if (node == null || node.isNull()) {
            return null;
        }
        if (node.canConvertToLong()) {
            return node.asLong();
        }
        try {
            return Long.parseLong(node.asText());
        } catch (NumberFormatException exception) {
            return null;
        }
    }

    private static void putIfText(Map<String, Object> target, String key, String value) {
        if (hasText(value)) {
            target.put(key, value.trim());
        }
    }

    private static String firstText(String first, String second, String fieldName) {
        if (hasText(first)) {
            return first.trim();
        }
        return requireText(second, fieldName);
    }

    private static String requireText(String value, String fieldName) {
        if (!hasText(value)) {
            throw new IllegalArgumentException(fieldName + " is required");
        }
        return value.trim();
    }

    private static boolean hasText(String value) {
        return value != null && !value.isBlank();
    }

    private static String normalizedText(String value) {
        return hasText(value) ? value.trim() : null;
    }

    private static String normalizedOptional(String value) {
        return hasText(value) ? value.trim().toUpperCase(Locale.ROOT) : null;
    }

    private static String availability(String value) {
        String normalized = requireText(value, "availability").trim().toLowerCase(Locale.ROOT).replace('_', ' ');
        if (!AVAILABILITY_VALUES.contains(normalized)) {
            throw new IllegalArgumentException("availability must be one of Meta catalog availability values");
        }
        return normalized;
    }

    private static String condition(String value) {
        String normalized = requireText(value, "condition").trim().toLowerCase(Locale.ROOT);
        if (!CONDITION_VALUES.contains(normalized)) {
            throw new IllegalArgumentException("condition must be NEW, REFURBISHED or USED");
        }
        return normalized;
    }

    private static String price(String value) {
        String price = requireText(value, "price");
        try {
            if (new BigDecimal(price).compareTo(BigDecimal.ZERO) <= 0) {
                throw new IllegalArgumentException("price must be greater than zero");
            }
        } catch (NumberFormatException exception) {
            throw new IllegalArgumentException("price must be a decimal number", exception);
        }
        return price;
    }

    private static String currency(String value) {
        String currency = requireText(value, "currency").toUpperCase(Locale.ROOT);
        if (!currency.matches("[A-Z]{3}")) {
            throw new IllegalArgumentException("currency must be an ISO 4217 code");
        }
        return currency;
    }

    private static String absoluteUrl(String value, String fieldName) {
        String url = requireText(value, fieldName);
        try {
            URI uri = new URI(url);
            String scheme = uri.getScheme();
            if (uri.getHost() == null || (!"http".equalsIgnoreCase(scheme) && !"https".equalsIgnoreCase(scheme))) {
                throw new IllegalArgumentException(fieldName + " must be an absolute http/https URL");
            }
        } catch (URISyntaxException exception) {
            throw new IllegalArgumentException(fieldName + " must be a valid URL", exception);
        }
        return url;
    }
}
