package dev.aidropshipping.metaadsexchange.meta.application;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.List;

import lombok.RequiredArgsConstructor;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.data.domain.PageRequest;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaCatalogEntity;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaCatalogProductEntity;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaCatalogProductRepository;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaCatalogRepository;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaProductFeedEntity;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaProductFeedRepository;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaProductSetEntity;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaProductSetRepository;

@Component
@RequiredArgsConstructor
@ConditionalOnProperty(prefix = "app.meta.catalog-sync", name = "enabled", havingValue = "true", matchIfMissing = true)
class MetaCatalogSyncScheduler {

    private static final Logger log = LoggerFactory.getLogger(MetaCatalogSyncScheduler.class);

    private final MetaCatalogRepository catalogRepository;
    private final MetaProductSetRepository productSetRepository;
    private final MetaProductFeedRepository productFeedRepository;
    private final MetaCatalogProductRepository productRepository;
    private final MetaCatalogService catalogService;
    private final Clock clock;

    @Value("${app.meta.catalog-sync.batch-size:25}")
    private int batchSize;

    @Value("${app.meta.catalog-sync.stale-after:PT6H}")
    private Duration staleAfter;

    @Scheduled(fixedDelayString = "${app.meta.catalog-sync.delay-ms:300000}")
    void syncDueCatalogs() {
        Instant syncBefore = clock.instant().minus(staleAfter);
        List<MetaCatalogEntity> dueCatalogs = catalogRepository.findDueForSync(
                syncBefore,
                PageRequest.of(0, batchSize)
        );
        for (MetaCatalogEntity catalog : dueCatalogs) {
            try {
                catalogService.syncCatalog(catalog.getMetaAccountId(), catalog.getOwnerUserId(), catalog.getId());
            } catch (RuntimeException exception) {
                log.warn("Meta catalog sync failed for local catalog {} / Meta catalog {}",
                        catalog.getId(), catalog.getMetaCatalogId(), exception);
            }
        }
        if (!dueCatalogs.isEmpty()) {
            log.info("Scheduled Meta catalog sync processed {} catalog(s)", dueCatalogs.size());
        }
        syncProductSets(syncBefore);
        syncProductFeeds(syncBefore);
        syncCatalogProducts(syncBefore);
    }

    private void syncProductSets(Instant syncBefore) {
        List<MetaProductSetEntity> dueProductSets = productSetRepository.findDueForSync(
                syncBefore,
                PageRequest.of(0, batchSize)
        );
        for (MetaProductSetEntity productSet : dueProductSets) {
            try {
                catalogService.syncProductSet(
                        productSet.getMetaAccountId(),
                        productSet.getOwnerUserId(),
                        productSet.getCatalogId(),
                        productSet.getId()
                );
            } catch (RuntimeException exception) {
                log.warn("Meta product set sync failed for local product set {} / Meta product set {}",
                        productSet.getId(), productSet.getMetaProductSetId(), exception);
            }
        }
        if (!dueProductSets.isEmpty()) {
            log.info("Scheduled Meta catalog sync processed {} product set(s)", dueProductSets.size());
        }
    }

    private void syncProductFeeds(Instant syncBefore) {
        List<MetaProductFeedEntity> dueFeeds = productFeedRepository.findDueForSync(
                syncBefore,
                PageRequest.of(0, batchSize)
        );
        for (MetaProductFeedEntity feed : dueFeeds) {
            try {
                catalogService.syncProductFeed(feed.getMetaAccountId(), feed.getOwnerUserId(), feed.getCatalogId(), feed.getId());
            } catch (RuntimeException exception) {
                log.warn("Meta product feed sync failed for local feed {} / Meta feed {}",
                        feed.getId(), feed.getMetaProductFeedId(), exception);
            }
        }
        if (!dueFeeds.isEmpty()) {
            log.info("Scheduled Meta catalog sync processed {} product feed(s)", dueFeeds.size());
        }
    }

    private void syncCatalogProducts(Instant syncBefore) {
        List<MetaCatalogProductEntity> dueProducts = productRepository.findDueForSync(
                syncBefore,
                PageRequest.of(0, batchSize)
        );
        for (MetaCatalogProductEntity product : dueProducts) {
            try {
                catalogService.syncProduct(product.getMetaAccountId(), product.getOwnerUserId(), product.getCatalogId(), product.getId());
            } catch (RuntimeException exception) {
                log.warn("Meta catalog product sync failed for local product {} / Meta product {}",
                        product.getId(), product.getMetaProductItemId(), exception);
            }
        }
        if (!dueProducts.isEmpty()) {
            log.info("Scheduled Meta catalog sync processed {} product(s)", dueProducts.size());
        }
    }
}
