package dev.aidropshipping.metaadsexchange.meta.application;

import com.facebook.ads.sdk.APIException;
import com.facebook.ads.sdk.AdCreative;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import dev.aidropshipping.metaadsexchange.config.meta.MetaBusinessSdkProperties;
import dev.aidropshipping.metaadsexchange.meta.domain.MetaCreativeFormat;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAccountEntity;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAssetEntity;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAssetRepository;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAssetStatus;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAssetType;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaCreativeEntity;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaCreativeRepository;
import dev.aidropshipping.metaadsexchange.web.dto.MetaCreativeCreateRequest;

import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

@Service
@RequiredArgsConstructor
@Slf4j
public class MetaCreativeService {

    private final MetaAccountService accountService;
    private final MetaAssetRepository assetRepository;
    private final MetaCreativeRepository creativeRepository;
    private final MetaApiContextFactory contextFactory;
    private final MetaBusinessSdkProperties metaProperties;
    private final MetaApiRateLimiter rateLimiter;

    @Transactional
    public MetaCreativeEntity create(UUID accountId, String ownerUserId, MetaCreativeCreateRequest request) {
        if (!metaProperties.writeEnabled()) {
            throw new IllegalStateException("Meta write operations are disabled");
        }
        if (request == null) {
            throw new IllegalArgumentException("request is required");
        }
        String name = MetaCreativeRequestValidator.name(request.name(), "name");
        String landingUrl = landingUrl(request.format(), request.landingUrl(), "landingUrl");
        String cta = MetaCreativeRequestValidator.cta(request.cta(), "cta");
        MetaAccountEntity account = accountService.getForRemoteCall(accountId, ownerUserId);
        List<MetaAssetEntity> assets = loadAssets(
                account,
                ownerUserId,
                MetaCreativeSpecFactory.requestedAssetIds(request)
        );
        MetaCreativeSpecFactory.PreparedCreative prepared = MetaCreativeSpecFactory.prepare(account, request, assets);
        MetaCreativeEntity creative = creativeRepository.save(MetaCreativeEntity.create(
                MetaCreativeEntity.MetaCreativeCreation.builder()
                        .ownerUserId(ownerUserId)
                        .metaAccountId(account.getId())
                        .assetId(prepared.primaryAssetId())
                        .assetIdsJson(prepared.assetIdsJson())
                        .name(name)
                        .headline(request.headline())
                        .primaryText(request.primaryText())
                        .description(request.description())
                        .cta(cta)
                        .landingUrl(landingUrl)
                        .format(prepared.format())
                        .objectStorySpecJson(prepared.objectStorySpecJson())
                        .instantExperienceId(prepared.instantExperienceId())
                        .productCatalogId(prepared.productCatalogId())
                        .productSetId(prepared.productSetId())
                        .build()
        ));
        log.info(
                "Creating Meta creative localCreativeId={} accountId={} metaAccountId={} name={} format={} assetIds={} pageId={} objectStorySpec={}",
                creative.getId(),
                account.getId(),
                account.getMetaAccountId(),
                name,
                prepared.format(),
                prepared.assetIdsJson(),
                MetaCreativeSpecFactory.effectivePageId(account, request.pageId()),
                objectStorySpecSummary(prepared.objectStorySpecJson())
        );

        try {
            AdCreative created = createMetaCreative(account, assets, creative);
            String metaCreativeId = metaCreativeId(created);
            if (!hasText(metaCreativeId)) {
                throw new IllegalStateException("Meta creative response did not contain id");
            }
            creative.markCreated(metaCreativeId);
            log.info("Meta creative created localCreativeId={} metaCreativeId={} name={}",
                    creative.getId(), metaCreativeId, name);
        } catch (MetaApiRateLimitException exception) {
            log.warn("Meta creative creation rate limited localCreativeId={} accountId={} metaAccountId={} operation={} error={}",
                    creative.getId(), account.getId(), account.getMetaAccountId(), exception.operation(), exception.getMessage());
            throw exception;
        } catch (APIException exception) {
            creative.markFailed(exception.getMessage());
            log.warn("Meta creative creation failed localCreativeId={} accountId={} metaAccountId={} name={} errorType={} error={}",
                    creative.getId(), account.getId(), account.getMetaAccountId(), name,
                    exception.getClass().getSimpleName(), exceptionForLog(exception), exception);
        } catch (RuntimeException exception) {
            creative.markFailed(exception.getMessage());
            log.warn("Meta creative creation failed localCreativeId={} accountId={} metaAccountId={} name={} errorType={} error={}",
                    creative.getId(), account.getId(), account.getMetaAccountId(), name,
                    exception.getClass().getSimpleName(), exceptionForLog(exception), exception);
        }
        return creativeRepository.save(creative);
    }

    AdCreative createMetaCreative(MetaAccountEntity account, MetaAssetEntity asset, MetaCreativeEntity creative)
            throws APIException {
        return createMetaCreative(account, List.of(asset), creative);
    }

    AdCreative createMetaCreative(MetaAccountEntity account, List<MetaAssetEntity> assets, MetaCreativeEntity creative)
            throws APIException {
        if (creative.getObjectStorySpecJson() != null && !creative.getObjectStorySpecJson().isBlank()) {
            var request = contextFactory.adAccountFor(account)
                    .createAdCreative()
                    .setName(creative.getName())
                    .setObjectStorySpec(creative.getObjectStorySpecJson());
            if (creative.getProductSetId() != null && !creative.getProductSetId().isBlank()) {
                request.setProductSetId(creative.getProductSetId());
            }
            return rateLimiter.callWithLocalWait(account, "creative.create", request::execute);
        }
        MetaAssetEntity asset = assets.getFirst();
        if (asset.getStatus() != MetaAssetStatus.UPLOADED || asset.getMetaImageHash() == null) {
            throw new IllegalStateException("Image asset must be uploaded to Meta before creating AdCreative");
        }
        if (asset.getType() != MetaAssetType.IMAGE) {
            throw new IllegalStateException("Single image AdCreative requires an image asset");
        }

        return rateLimiter.callWithLocalWait(account, "creative.create", () -> contextFactory.adAccountFor(account)
                .createAdCreative()
                .setName(creative.getName())
                .setTitle(creative.getHeadline())
                .setBody(creative.getPrimaryText())
                .setImageHash(asset.getMetaImageHash())
                .setLinkUrl(requireText(creative.getLandingUrl(), "landingUrl"))
                .execute());
    }

    List<MetaAssetEntity> loadAssets(MetaAccountEntity account, String ownerUserId, List<UUID> assetIds) {
        List<MetaAssetEntity> assets = new ArrayList<>();
        for (UUID assetId : assetIds) {
            MetaAssetEntity asset = assetRepository.findByIdAndOwnerUserIdAndMetaAccountId(
                            assetId,
                            ownerUserId,
                            account.getId()
                    )
                    .orElseThrow(() -> new MetaResourceNotFoundException("Meta asset not found: " + assetId));
            assets.add(asset);
        }
        return assets;
    }

    private static String callToActionJson(String cta, String landingUrl) {
        String type = cta != null && !cta.isBlank() ? cta : "LEARN_MORE";
        return "{\"type\":\"" + escape(type) + "\",\"value\":{\"link\":\"" + escape(landingUrl) + "\"}}";
    }

    private static String landingUrl(MetaCreativeFormat format, String value, String fieldName) {
        return MetaCreativeRequestValidator.landingUrl(format, value, fieldName);
    }

    private static String requireText(String value, String fieldName) {
        if (value == null || value.isBlank()) {
            throw new IllegalArgumentException(fieldName + " is required");
        }
        return value;
    }

    private static boolean hasText(String value) {
        return value != null && !value.isBlank();
    }

    private static String metaCreativeId(AdCreative created) {
        if (created == null) {
            return null;
        }
        if (hasText(created.getFieldId())) {
            return created.getFieldId();
        }
        return created.getId();
    }

    private static String objectStorySpecSummary(String value) {
        if (!hasText(value)) {
            return "missing";
        }
        return "present(length=%d,hash=%s,pageId=%s,linkData=%s,templateData=%s,videoData=%s)"
                .formatted(
                        value.length(),
                        Integer.toHexString(value.hashCode()),
                        value.contains("\"page_id\""),
                        value.contains("\"link_data\""),
                        value.contains("\"template_data\""),
                        value.contains("\"video_data\"")
                );
    }

    private static String exceptionForLog(Exception exception) {
        if (exception instanceof APIException apiException && hasText(apiException.getRawResponse())) {
            return truncate(apiException.getRawResponse(), 2000);
        }
        return truncate(exception.getMessage(), 2000);
    }

    private static String truncate(String value, int maxLength) {
        if (value == null || value.length() <= maxLength) {
            return value;
        }
        return value.substring(0, maxLength);
    }

    private static String escape(String value) {
        return value == null ? "" : value.replace("\\", "\\\\").replace("\"", "\\\"");
    }
}
