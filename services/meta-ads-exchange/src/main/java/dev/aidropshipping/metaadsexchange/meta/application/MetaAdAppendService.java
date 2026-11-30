package dev.aidropshipping.metaadsexchange.meta.application;

import com.facebook.ads.sdk.APIException;
import com.facebook.ads.sdk.Ad;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import dev.aidropshipping.metaadsexchange.meta.domain.MetaCreativeFormat;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAccountEntity;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAssetEntity;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAssetType;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaCreativeEntity;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaCreativeStatus;
import dev.aidropshipping.metaadsexchange.web.dto.MetaAdAppendRequest;
import dev.aidropshipping.metaadsexchange.web.dto.MetaCreativeCreateRequest;

import java.util.List;
import java.util.Locale;
import java.util.UUID;

/**
 * Dodanie jednej reklamy do istniejącego zestawu — poza pełnym startem kampanii.
 * Ta sama droga, co przy starcie: opis pliku w bibliotece → import do Meta → kreacja → reklama.
 * Nic nie jest wymyślane po stronie serwera: bez pliku z biblioteki nie ma reklamy.
 */
@Service
@Slf4j
@RequiredArgsConstructor
public class MetaAdAppendService {

    private final MetaAccountService accountService;
    private final MetaAccountCampaignManagementService managementService;
    private final CreativeLibrarySourceClient librarySource;
    private final MetaLibraryAssetImportService assetImports;
    private final MetaCreativeService creativeService;
    private final MetaCampaignCacheService campaignCacheService;
    private final MetaApiContextFactory contextFactory;
    private final MetaApiRateLimiter rateLimiter;

    public MetaAdSummary append(UUID accountId, String ownerUserId, String adSetId, MetaAdAppendRequest request) throws APIException {
        if (request == null || request.creative() == null) throw new IllegalArgumentException("creative is required");
        var creative = request.creative();
        String adName = requireText(request.name(), "name");
        if (request.productId() == null) throw new IllegalArgumentException("productId is required");
        if (creative.libraryCreativeId() == null) throw new IllegalArgumentException("creative.libraryCreativeId is required");
        requireText(creative.renderUrl(), "creative.renderUrl");
        MetaCreativeFormat format = creative.format() != null ? creative.format() : MetaCreativeFormat.SINGLE_IMAGE;
        if (format != MetaCreativeFormat.SINGLE_IMAGE && format != MetaCreativeFormat.SINGLE_VIDEO)
            throw new IllegalArgumentException("Dodanie reklamy do zestawu obsługuje tylko pojedynczy obraz lub pojedyncze wideo.");
        if (creative.checksum() != null && !creative.checksum().matches("[a-f0-9]{64}"))
            throw new IllegalArgumentException("creative.checksum must be sha256 hex");
        // Strona reklamy (np. Strona marki); zły format — odmowa przed importem pliku i zapisem w Meta.
        String pageId = MetaCreativeRequestValidator.pageId(creative.pageId(), "creative.pageId");
        String status = request.status() == null || request.status().isBlank()
                ? "PAUSED" : request.status().trim().toUpperCase(Locale.ROOT);
        if (!status.equals("ACTIVE") && !status.equals("PAUSED"))
            throw new IllegalArgumentException("status must be ACTIVE or PAUSED");

        MetaAccountEntity account = accountService.getForRemoteCall(accountId, ownerUserId);
        MetaAdSetSummary adSet = managementService.getAdSet(accountId, ownerUserId, adSetId);

        var selection = new CreativeLibrarySourceClient.Selection(request.productId(), creative.libraryCreativeId(), creative.renderUrl());
        var descriptor = librarySource.describe(selection);
        if (creative.checksum() != null && !creative.checksum().equals(descriptor.checksum()))
            throw new IllegalStateException("Kreacja zmieniła się od wyboru w bibliotece. Wybierz aktualną wersję.");
        MetaAssetType expected = format == MetaCreativeFormat.SINGLE_VIDEO ? MetaAssetType.VIDEO : MetaAssetType.IMAGE;
        if (descriptor.type() != expected)
            throw new IllegalArgumentException(format == MetaCreativeFormat.SINGLE_VIDEO
                    ? "Wybrana kreacja nie jest wideo. Wybierz plik wideo w bibliotece."
                    : "Wybrana kreacja nie jest obrazem. Wybierz obraz w bibliotece.");

        MetaAssetEntity asset = assetImports.importAsset(accountId, ownerUserId, descriptor);
        String creativeName = creative.name() != null && !creative.name().isBlank() ? creative.name().trim() : adName;
        MetaCreativeEntity created = creativeService.create(accountId, ownerUserId, new MetaCreativeCreateRequest(
                asset.getId(), creativeName, creative.headline(), creative.primaryText(), creative.description(),
                creative.cta(), creative.landingUrl(), format, null, null, null, null, null, pageId));
        if (created.getStatus() != MetaCreativeStatus.CREATED || created.getMetaCreativeId() == null)
            throw new IllegalStateException(created.getErrorMessage() != null
                    ? "Meta odrzuciła kreację: " + created.getErrorMessage()
                    : "Meta nie utworzyła kreacji.");
        String metaCreativeId = created.getMetaCreativeId();

        Ad ad = rateLimiter.callWithLocalWait(account, "adset.ad.append", () ->
                contextFactory.adAccountFor(account)
                        .createAd()
                        .setName(adName)
                        .setAdsetId(adSet.id())
                        .setCreative("{\"creative_id\":\"" + metaCreativeId.replace("\"", "") + "\"}")
                        .setStatus(status.equals("ACTIVE") ? Ad.EnumStatus.VALUE_ACTIVE : Ad.EnumStatus.VALUE_PAUSED)
                        .execute());
        String adId = ad.getFieldId() != null ? ad.getFieldId() : ad.getId();
        log.info("Meta ad appended accountId={} metaAccountId={} adSetId={} adId={} creativeId={} format={} status={} pageId={}",
                account.getId(), account.getMetaAccountId(), adSet.id(), adId, metaCreativeId, format, status,
                MetaCreativeSpecFactory.effectivePageId(account, pageId));
        MetaAdSummary summary = managementService.getAd(accountId, ownerUserId, adId);
        campaignCacheService.upsertAds(account.getMetaAccountId(), List.of(summary));
        return summary;
    }

    private static String requireText(String value, String field) {
        if (value == null || value.isBlank()) throw new IllegalArgumentException(field + " is required");
        return value.trim();
    }
}
