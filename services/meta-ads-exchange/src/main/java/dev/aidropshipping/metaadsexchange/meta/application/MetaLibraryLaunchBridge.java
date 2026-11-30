package dev.aidropshipping.metaadsexchange.meta.application;

import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAccountEntity;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAssetType;
import dev.aidropshipping.metaadsexchange.web.dto.*;
import java.util.*;

/** Explicit library references keep their source identity in the durable launch
 * request; only the transient execution payload uses account-scoped Meta asset IDs. */
@Service
@RequiredArgsConstructor
public class MetaLibraryLaunchBridge {
    private final CreativeLibrarySourceClient source;
    private final MetaLibraryAssetImportService imports;

    public static boolean usesLibrary(MetaFullLaunchRequest request) {
        return request.libraryAssets() != null && !request.libraryAssets().isEmpty();
    }

    public MetaFullLaunchRequest snapshot(MetaFullLaunchRequest request) {
        if (!usesLibrary(request)) return request;
        var descriptors = inspect(request);
        var pinned = new LinkedHashMap<UUID, MetaLibraryAssetRequest>();
        descriptors.forEach((id,d) -> pinned.put(id, new MetaLibraryAssetRequest(d.selection().renderUrl(),d.checksum())));
        return request.withLibraryAssets(pinned);
    }

    public void validate(MetaAccountEntity account, MetaFullLaunchRequest request) {
        validateTypes(account,request,inspect(request));
    }

    public void validateAccepted(MetaAccountEntity account, MetaFullLaunchRequest request) {
        validateTypes(account,request,inspectAccepted(account,account.getOwnerUserId(),request));
    }

    private void validateTypes(MetaAccountEntity account, MetaFullLaunchRequest request,
                               Map<UUID,CreativeLibrarySourceClient.Descriptor> descriptors) {
        var media = new HashMap<UUID, MetaAssetType>();
        descriptors.forEach((id,descriptor) -> media.put(id, descriptor.type()));
        for (var creative : request.creatives())
            MetaCreativeSpecFactory.validateLibraryInput(account,creative,media,request.productCatalogId(),request.productSetId(),request.pageId());
    }

    public MetaFullLaunchRequest materialize(MetaAccountEntity account, String owner, MetaFullLaunchRequest request) {
        if (!usesLibrary(request)) return request;
        var descriptors = inspectAccepted(account,owner,request);
        var ids = new HashMap<UUID,UUID>();
        descriptors.forEach((id,d) -> ids.put(id,imports.importAsset(account.getId(),owner,d).getId()));
        List<MetaFullLaunchCreativeRequest> creatives = request.creatives().stream().map(c -> new MetaFullLaunchCreativeRequest(
                c.name(), c.assetId() == null ? null : required(ids,c.assetId()),c.headline(),c.primaryText(),c.description(),c.cta(),c.landingUrl(),c.format(),
                c.carouselCards() == null ? null : c.carouselCards().stream().map(card -> new MetaCreativeCarouselCardRequest(
                        required(ids,card.assetId()),card.headline(),card.description(),card.cta(),card.landingUrl())).toList(),
                c.instantExperienceId(),c.productCatalogId(),c.productSetId(),c.placementCustomizationRules())).toList();
        return request.withResolvedCreatives(creatives);
    }

    private Map<UUID,CreativeLibrarySourceClient.Descriptor> inspectAccepted(MetaAccountEntity account, String owner, MetaFullLaunchRequest request) {
        return inspect(request,(selection,input)->{
            if(input.checksum()==null) throw new IllegalStateException("Brakuje utrwalonej wersji kreacji w zleceniu kampanii.");
            var recovered=imports.recover(account,owner,selection,input.checksum());
            return recovered.map(MetaLibraryAssetImportService.Recovered::descriptor).orElseGet(()->source.describe(selection));
        });
    }
    private Map<UUID,CreativeLibrarySourceClient.Descriptor> inspect(MetaFullLaunchRequest request) {
        return inspect(request,(selection,input)->source.describe(selection));
    }
    private Map<UUID,CreativeLibrarySourceClient.Descriptor> inspect(MetaFullLaunchRequest request,
            java.util.function.BiFunction<CreativeLibrarySourceClient.Selection,MetaLibraryAssetRequest,CreativeLibrarySourceClient.Descriptor> describe) {
        UUID product;
        try { product = UUID.fromString(request.productId()); }
        catch (RuntimeException _) { throw new IllegalArgumentException("Kreacje z biblioteki wymagają wybranego produktu."); }
        var referenced = new HashSet<UUID>();
        if (request.creatives() == null || request.creatives().isEmpty()) throw new IllegalArgumentException("At least one creative is required");
        for (var c : request.creatives()) {
            var used = MetaCreativeSpecFactory.requestedAssetIds(c);
            if (c.assetId() != null && !used.contains(c.assetId()))
                throw new IllegalArgumentException("Główny plik reklamy musi należeć do wybranych plików tego formatu.");
            referenced.addAll(used);
        }
        if (request.libraryAssets() == null || !referenced.equals(request.libraryAssets().keySet()))
            throw new IllegalArgumentException("Każda wybrana kreacja wymaga jednoznacznej wersji z biblioteki produktu.");
        var result = new LinkedHashMap<UUID,CreativeLibrarySourceClient.Descriptor>();
        for (UUID id : referenced.stream().sorted().toList()) {
            var input = request.libraryAssets().get(id);
            if (input == null || input.renderUrl() == null || input.renderUrl().isBlank()
                    || (input.checksum() != null && !input.checksum().matches("[a-f0-9]{64}")))
                throw new IllegalArgumentException("Wybierz gotową wersję każdej kreacji w bibliotece.");
            var descriptor = describe.apply(new CreativeLibrarySourceClient.Selection(product,id,input.renderUrl()),input);
            if (input.checksum() != null && !input.checksum().equals(descriptor.checksum()))
                throw new IllegalStateException("Kreacja zmieniła się od zapisania zlecenia. Wybierz aktualną wersję i utwórz nowe zlecenie.");
            result.put(id,descriptor);
        }
        return result;
    }
    private static UUID required(Map<UUID,UUID> ids, UUID original) {
        UUID id = ids.get(original);
        if (id == null) throw new IllegalStateException("Brakuje powiązania wybranej kreacji z Meta.");
        return id;
    }
}
