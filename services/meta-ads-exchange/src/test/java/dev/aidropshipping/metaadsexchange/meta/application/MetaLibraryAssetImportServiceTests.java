package dev.aidropshipping.metaadsexchange.meta.application;

import io.minio.MinioClient;
import io.minio.PutObjectArgs;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import dev.aidropshipping.metaadsexchange.config.storage.AppStorageProperties;
import dev.aidropshipping.metaadsexchange.meta.persistence.*;
import dev.aidropshipping.metaadsexchange.web.dto.MetaAssetUploadFromStorageRequest;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.*;
import java.util.function.Supplier;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

class MetaLibraryAssetImportServiceTests {
    private final MetaAccountService accounts = mock(MetaAccountService.class);
    private final CreativeLibrarySourceClient source = mock(CreativeLibrarySourceClient.class);
    private final MinioClient storage = mock(MinioClient.class);
    private final MetaAssetUploadService uploads = mock(MetaAssetUploadService.class);
    private final MetaAssetRepository assets = mock(MetaAssetRepository.class);
    private final MetaOperationJournal journal = mock(MetaOperationJournal.class);
    private final MetaLibraryAssetImportService service = new MetaLibraryAssetImportService(accounts,source,storage,
            new AppStorageProperties(null,null,null,"meta-creatives",null),uploads,assets,journal);
    private MetaAccountEntity account;
    private final String owner = "owner-a";
    private final CreativeLibrarySourceClient.Descriptor descriptor = new CreativeLibrarySourceClient.Descriptor(
            new CreativeLibrarySourceClient.Selection(UUID.randomUUID(),UUID.randomUUID(),"https://panel.test/image.png"),
            "a".repeat(64),4,"image/png",MetaAssetType.IMAGE,"image.png");
    private MetaAssetEntity uploaded;
    private Path temp;
    @BeforeEach void setup() throws Exception {
        account = MetaAccountEntity.create(MetaAccountEntity.MetaAccountCreation.builder().ownerUserId(owner).metaAccountId("123456").name("test").build());
        when(accounts.getForRemoteCall(account.getId(),owner)).thenReturn(account);
        var folder = Files.createTempDirectory("import-test-"); temp = Files.write(folder.resolve("content"),new byte[]{1,2,3,4});
        when(source.download(descriptor)).thenReturn(new CreativeLibrarySourceClient.Download(temp,folder));
        uploaded = MetaAssetEntity.create(MetaAssetEntity.MetaAssetCreation.builder().ownerUserId(owner).metaAccountId(account.getId())
                .type(MetaAssetType.IMAGE).storagePath(MetaLibraryAssetImportService.storagePath(owner,descriptor))
                .originalFilename(descriptor.originalFilename()).mimeType(descriptor.mimeType()).sizeBytes(descriptor.sizeBytes()).checksum(descriptor.checksum()).build());
        uploaded.markUploaded("image-hash",null,account.getMetaAccountId());
        when(uploads.uploadLibraryAsset(eq(account.getId()),eq(owner),eq(account.getMetaAccountId()),any(),eq(MetaAssetType.IMAGE))).thenReturn(uploaded);
        when(assets.findByIdAndOwnerUserIdAndMetaAccountId(uploaded.getId(),owner,account.getId())).thenReturn(Optional.of(uploaded));
        when(journal.performLibraryAssetImport(eq(owner),eq(account.getId()),anyString(),anyMap(),any())).thenAnswer(call -> call.<Supplier<String>>getArgument(4).get());
    }
    @org.junit.jupiter.api.AfterEach void cleanup() throws Exception {
        if(temp!=null){ Files.deleteIfExists(temp);Files.deleteIfExists(temp.getParent()); }
    }
    @Test void copiesVerifiedBytesThenUploadsAndValidatesDurableReceipt() throws Exception {
        assertThat(service.importAsset(account.getId(),owner,descriptor)).isSameAs(uploaded);
        var order = inOrder(accounts,source,storage,journal,uploads,assets);
        order.verify(accounts).getForRemoteCall(account.getId(),owner);
        order.verify(source).download(descriptor);order.verify(storage).putObject(any(PutObjectArgs.class));
        order.verify(journal).performLibraryAssetImport(eq(owner),eq(account.getId()),anyString(),anyMap(),any());
        var request = ArgumentCaptor.forClass(MetaAssetUploadFromStorageRequest.class);
        order.verify(uploads).uploadLibraryAsset(eq(account.getId()),eq(owner),eq(account.getMetaAccountId()),request.capture(),eq(MetaAssetType.IMAGE));
        order.verify(assets).findByIdAndOwnerUserIdAndMetaAccountId(uploaded.getId(),owner,account.getId());
        assertThat(request.getValue().checksum()).isEqualTo(descriptor.checksum());assertThat(temp).doesNotExist();
    }
    MetaOperationJournal.LibraryReceipt receipt() {
        return new MetaOperationJournal.LibraryReceipt(uploaded.getId().toString(),new com.fasterxml.jackson.databind.ObjectMapper().valueToTree(Map.of(
                "productId",descriptor.selection().productId().toString(),"creativeId",descriptor.selection().creativeId().toString(),
                "checksum",descriptor.checksum(),"sizeBytes",descriptor.sizeBytes(),"mimeType",descriptor.mimeType(),
                "type",descriptor.type().name(),"storagePath",uploaded.getStoragePath(),"metaAccountId",account.getMetaAccountId())));
    }
    @Test void completedJournalReceiptReusesAssetWithoutUploadingAgain() {
        when(journal.completedLibraryImport(eq(owner),eq(account.getId()),anyString())).thenReturn(Optional.of(receipt()));
        assertThat(service.importAsset(account.getId(),owner,descriptor)).isSameAs(uploaded);
        verifyNoInteractions(source,storage,uploads);
        verify(journal,never()).performLibraryAssetImport(any(),any(),any(),anyMap(),any());
    }
    @Test void unknownJournalReceiptNeverRepeatsProviderCall() {
        when(journal.completedLibraryImport(eq(owner),eq(account.getId()),anyString())).thenThrow(new IllegalStateException("uncertain"));
        assertThatThrownBy(() -> service.importAsset(account.getId(),owner,descriptor)).hasMessage("uncertain");
        verifyNoInteractions(source,storage,uploads,assets);
    }
    @Test void changedOrMissingSourceCannotReachStorageOrProvider() {
        when(source.download(descriptor)).thenThrow(new IllegalStateException("changed source"));
        assertThatThrownBy(() -> service.importAsset(account.getId(),owner,descriptor)).hasMessage("changed source");
        verifyNoInteractions(storage,uploads,assets);
        verify(journal,never()).performLibraryAssetImport(any(),any(),any(),anyMap(),any());
    }
    @Test void localCopyFailureDoesNotClaimAnExternalWrite() throws Exception {
        when(storage.putObject(any(PutObjectArgs.class))).thenThrow(new IllegalStateException("storage unavailable"));
        assertThatThrownBy(() -> service.importAsset(account.getId(),owner,descriptor)).isInstanceOf(IllegalStateException.class);
        verifyNoInteractions(uploads,assets);verify(journal,never()).performLibraryAssetImport(any(),any(),any(),anyMap(),any());assertThat(temp).doesNotExist();
    }
    @Test void failedUploadDoesNotBecomeASuccessReceipt() {
        uploaded.markFailed("provider failed");
        assertThatThrownBy(() -> service.importAsset(account.getId(),owner,descriptor)).hasMessageContaining("nie potwierdziła");
        verifyNoInteractions(assets);
    }
    @Test void recordedAssetCannotBelongToAnotherRemoteAccount() {
        when(journal.performLibraryAssetImport(eq(owner),eq(account.getId()),anyString(),anyMap(),any())).thenReturn(uploaded.getId().toString());
        uploaded.markUploaded("hash",null,"another-meta-account");
        assertThatThrownBy(() -> service.importAsset(account.getId(),owner,descriptor)).hasMessageContaining("nie potwierdziła");
        verifyNoInteractions(uploads);
    }
    @Test void confirmedProofWithMissingAssetCannotFallBackToSource() {
        when(journal.completedLibraryImport(eq(owner),eq(account.getId()),anyString())).thenReturn(Optional.of(receipt()));
        when(assets.findByIdAndOwnerUserIdAndMetaAccountId(uploaded.getId(),owner,account.getId())).thenReturn(Optional.empty());
        assertThatThrownBy(()->service.importAsset(account.getId(),owner,descriptor)).hasMessageContaining("Brakuje");
        verifyNoInteractions(source,storage,uploads);
    }
    @Test void recoveredProofMustMatchProductAndMetadata() {
        when(journal.completedLibraryImport(eq(owner),eq(account.getId()),anyString())).thenReturn(Optional.of(receipt()));
        var another=new CreativeLibrarySourceClient.Selection(UUID.randomUUID(),descriptor.selection().creativeId(),descriptor.selection().renderUrl());
        assertThatThrownBy(()->service.recover(account,owner,another,descriptor.checksum())).hasMessageContaining("innej wersji");
        var changed=new CreativeLibrarySourceClient.Descriptor(descriptor.selection(),descriptor.checksum(),5,descriptor.mimeType(),descriptor.type(),descriptor.originalFilename());
        assertThatThrownBy(()->service.importAsset(account.getId(),owner,changed)).hasMessageContaining("Metadane");
        verifyNoInteractions(source,storage,uploads);
    }

    @Test void deniesWrongOwnerBeforeReadingLibrary() {
        when(accounts.getForRemoteCall(account.getId(),"other-owner")).thenReturn(account);
        assertThatThrownBy(() -> service.importAsset(account.getId(),"other-owner",descriptor)).isInstanceOf(IllegalArgumentException.class);
        verifyNoInteractions(source,storage,journal,uploads,assets);
    }
    @Test void accountRebindingIsRejectedBeforeAnyProviderOrStorageRead() {
        var context = mock(MetaApiContextFactory.class);
        var uploader = new MetaAssetUploadService(accounts,assets,context,
                new dev.aidropshipping.metaadsexchange.config.meta.MetaBusinessSdkProperties(null,null,null,null,null,false,false,true,false,null,0),
                new AppStorageProperties(null,null,null,"meta-creatives",null),storage,mock(MetaApiRateLimiter.class));
        var request = new MetaAssetUploadFromStorageRequest("library/file.png","image.png","image/png",4L,"a".repeat(64));
        assertThatThrownBy(() -> uploader.uploadLibraryAsset(account.getId(),owner,"different-account",request,MetaAssetType.IMAGE))
                .hasMessageContaining("account changed");
        verifyNoInteractions(storage,context,assets);
    }

    @Test void sourceVersionAndRemoteAccountHaveSeparateReceiptKeys() {
        var changed = new CreativeLibrarySourceClient.Descriptor(descriptor.selection(),"b".repeat(64),descriptor.sizeBytes(),descriptor.mimeType(),descriptor.type(),descriptor.originalFilename());
        assertThat(MetaLibraryAssetImportService.receiptKey(account,changed)).isNotEqualTo(MetaLibraryAssetImportService.receiptKey(account,descriptor));
        var other = MetaAccountEntity.create(MetaAccountEntity.MetaAccountCreation.builder().ownerUserId(owner).metaAccountId("999999").name("other").build());
        assertThat(MetaLibraryAssetImportService.receiptKey(other,descriptor)).isNotEqualTo(MetaLibraryAssetImportService.receiptKey(account,descriptor));
        assertThat(MetaLibraryAssetImportService.storagePath("other-owner",descriptor)).isNotEqualTo(MetaLibraryAssetImportService.storagePath(owner,descriptor));
    }
}
