package dev.aidropshipping.metaadsexchange.meta.application;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import dev.aidropshipping.metaadsexchange.automation.domain.CampaignPreset;
import dev.aidropshipping.metaadsexchange.meta.domain.*;
import dev.aidropshipping.metaadsexchange.meta.persistence.*;
import dev.aidropshipping.metaadsexchange.web.dto.*;
import java.util.*;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;
import static org.mockito.ArgumentMatchers.*;

class MetaLibraryLaunchBridgeTests {
    private final CreativeLibrarySourceClient source = mock(CreativeLibrarySourceClient.class);
    private final MetaLibraryAssetImportService imports = mock(MetaLibraryAssetImportService.class);
    private final MetaLibraryLaunchBridge bridge = new MetaLibraryLaunchBridge(source,imports);
    private final UUID product = UUID.randomUUID(), first = UUID.randomUUID(), second = UUID.randomUUID();
    private final MetaAccountEntity account = MetaAccountEntity.create(MetaAccountEntity.MetaAccountCreation.builder()
            .ownerUserId("owner").metaAccountId("123456").pageId("654321").name("test").build());
    private MetaFullLaunchRequest request(MetaCreativeFormat format, List<UUID> ids) {
        var c = new MetaFullLaunchCreativeRequest("creative",ids.getFirst(),"Title","Text",null,"SHOP_NOW","https://shop.example/",format,
                format == MetaCreativeFormat.CAROUSEL ? ids.stream().map(id -> new MetaCreativeCarouselCardRequest(id,"Card",null,"SHOP_NOW","https://shop.example/")).toList() : null);
        var library = new LinkedHashMap<UUID,MetaLibraryAssetRequest>();
        for(UUID id:ids)library.put(id,new MetaLibraryAssetRequest("https://panel.example/"+id+".jpg",null));
        return new MetaFullLaunchRequest("launch",null,product.toString(),MetaCampaignType.TEST,CampaignPreset.TRAFFIC,
                List.of(),List.of(c),List.of(),false,null,null,"attempt").withLibraryAssets(library);
    }
    private void sourceType(MetaAssetType type) {
        when(source.describe(any())).thenAnswer(call -> {
            var selection = call.<CreativeLibrarySourceClient.Selection>getArgument(0);
            return new CreativeLibrarySourceClient.Descriptor(selection,"a".repeat(64),4,type == MetaAssetType.IMAGE ? "image/jpeg" : "video/mp4",type,selection.creativeId() + (type == MetaAssetType.IMAGE ? ".jpg" : ".mp4"));
        });
    }
    @Test void preflightChecksUnuploadedSourceWithoutInventingMediaIds() {
        sourceType(MetaAssetType.IMAGE);
        bridge.validate(account,request(MetaCreativeFormat.SINGLE_IMAGE,List.of(first)));
        verify(source).describe(any()); verifyNoInteractions(imports);
    }
    @Test void wrongMediaTypeIsRejectedBeforeAnyUpload() {
        sourceType(MetaAssetType.IMAGE);
        assertThatThrownBy(() -> bridge.validate(account,request(MetaCreativeFormat.SINGLE_VIDEO,List.of(first)))).hasMessageContaining("nie jest wideo");
        verifyNoInteractions(imports);
    }
    @Test void queuedRequestPinsHashAndNeverSubstitutesNewContentOnRetry() {
        sourceType(MetaAssetType.IMAGE);
        var pinned = bridge.snapshot(request(MetaCreativeFormat.SINGLE_IMAGE,List.of(first)));
        assertThat(pinned.libraryAssets().get(first).checksum()).isEqualTo("a".repeat(64));
        var selected = new CreativeLibrarySourceClient.Selection(product,first,pinned.libraryAssets().get(first).renderUrl());
        when(source.describe(selected)).thenReturn(new CreativeLibrarySourceClient.Descriptor(selected,"b".repeat(64),4,"image/jpeg",MetaAssetType.IMAGE,first+".jpg"));
        assertThatThrownBy(() -> bridge.materialize(account,"owner",pinned)).hasMessageContaining("zmieniła");
        verify(imports,never()).importAsset(any(),any(),any());
    }
    @Test void missingSnapshotCannotReachProvider() {
        sourceType(MetaAssetType.IMAGE);
        assertThatThrownBy(() -> bridge.materialize(account,"owner",request(MetaCreativeFormat.SINGLE_IMAGE,List.of(first)))).hasMessageContaining("utrwalonej");
        verifyNoInteractions(imports);
    }
    @Test void acceptedValidationUsesReceiptButNewPreflightStillRequiresCurrentSource() {
        sourceType(MetaAssetType.IMAGE);var pinned=bridge.snapshot(request(MetaCreativeFormat.SINGLE_IMAGE,List.of(first)));
        var selected=new CreativeLibrarySourceClient.Selection(product,first,pinned.libraryAssets().get(first).renderUrl());
        var descriptor=new CreativeLibrarySourceClient.Descriptor(selected,"a".repeat(64),4,"image/jpeg",MetaAssetType.IMAGE,first+".jpg");
        when(imports.recover(eq(account),eq("owner"),eq(selected),eq("a".repeat(64)))).thenReturn(Optional.of(new MetaLibraryAssetImportService.Recovered(descriptor,null)));
        doThrow(new IllegalStateException("source deleted")).when(source).describe(any());clearInvocations(source);
        bridge.validateAccepted(account,pinned);verifyNoInteractions(source);
        assertThatThrownBy(()->bridge.validate(account,pinned)).hasMessage("source deleted");
    }

    @Test void descriptorSetMustMatchExactlyTheReferencedLibraryFiles() {
        var r = request(MetaCreativeFormat.SINGLE_IMAGE,List.of(first));
        assertThatThrownBy(() -> bridge.snapshot(r.withLibraryAssets(Map.of(second,new MetaLibraryAssetRequest("other",null))))).hasMessageContaining("jednoznacznej");
        verifyNoInteractions(source,imports);
    }
    @Test void carouselMaterializationPreservesOrderAndSourceRequestIsImmutable() {
        sourceType(MetaAssetType.IMAGE);
        var pinned = bridge.snapshot(request(MetaCreativeFormat.CAROUSEL,List.of(second,first)));
        var mapped = new HashMap<UUID,UUID>();
        when(imports.importAsset(eq(account.getId()),eq("owner"),any())).thenAnswer(call -> {
            var d = call.<CreativeLibrarySourceClient.Descriptor>getArgument(2);
            var asset = MetaAssetEntity.create(MetaAssetEntity.MetaAssetCreation.builder().ownerUserId("owner").metaAccountId(account.getId()).type(MetaAssetType.IMAGE).storagePath("path").build());
            mapped.put(d.selection().creativeId(),asset.getId());return asset;
        });
        var resolved = bridge.materialize(account,"owner",pinned);
        assertThat(resolved.creatives().getFirst().carouselCards().stream().map(MetaCreativeCarouselCardRequest::assetId)).containsExactly(mapped.get(second),mapped.get(first));
        assertThat(pinned.creatives().getFirst().carouselCards().getFirst().assetId()).isEqualTo(second);
        assertThat(resolved.libraryAssets()).isNull(); assertThat(pinned.libraryAssets()).hasSize(2);
        assertThat(resolved.publish()).isFalse();assertThat(resolved.idempotencyKey()).isEqualTo(pinned.idempotencyKey());
        verify(imports,times(2)).importAsset(eq(account.getId()),eq("owner"),any());
    }
    @Test void unreferencedPrimaryAssetIsRejectedBeforeSourceOrUpload() {
        var base=request(MetaCreativeFormat.CAROUSEL,List.of(first,second));var original=base.creatives().getFirst();
        for(var format:List.of(MetaCreativeFormat.CAROUSEL,MetaCreativeFormat.COLLECTION)) {
            var invalid=new MetaFullLaunchCreativeRequest(original.name(),UUID.randomUUID(),original.headline(),original.primaryText(),null,"SHOP_NOW",original.landingUrl(),format,original.carouselCards());
            var request=base.withResolvedCreatives(List.of(invalid)).withLibraryAssets(base.libraryAssets());
            assertThatThrownBy(()->bridge.snapshot(request)).hasMessageContaining("Główny plik");
        }
        verifyNoInteractions(source,imports);
    }

    @Test void sharedCreativeVersionIsDescribedOncePerValidation() {
        sourceType(MetaAssetType.IMAGE);
        var single = request(MetaCreativeFormat.SINGLE_IMAGE,List.of(first));
        var multiple = new MetaFullLaunchRequest(single.name(),null,single.productId(),single.campaignType(),single.preset(),single.adSets(),
                List.of(single.creatives().getFirst(),single.creatives().getFirst()),single.ads(),false,null,null,"attempt",single.libraryAssets());
        bridge.validate(account,multiple); verify(source,times(1)).describe(any());verifyNoInteractions(imports);
    }
    @Test void oldPayloadsDoNotGainNullFieldOrLoseIdempotencyCompatibility() throws Exception {
        var old = request(MetaCreativeFormat.SINGLE_IMAGE,List.of(first)).withLibraryAssets(null);
        var mapper = new ObjectMapper();String json=mapper.writeValueAsString(old);
        assertThat(json).doesNotContain("libraryAssets");
        assertThat(mapper.readValue(json,MetaFullLaunchRequest.class)).isEqualTo(old);
    }
}
