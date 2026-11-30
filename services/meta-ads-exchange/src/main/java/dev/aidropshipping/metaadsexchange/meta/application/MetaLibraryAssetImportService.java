package dev.aidropshipping.metaadsexchange.meta.application;

import io.minio.MinioClient;
import io.minio.PutObjectArgs;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import dev.aidropshipping.metaadsexchange.config.storage.AppStorageProperties;
import dev.aidropshipping.metaadsexchange.meta.persistence.*;
import dev.aidropshipping.metaadsexchange.web.dto.MetaAssetUploadFromStorageRequest;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.security.MessageDigest;
import java.util.HexFormat;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;

/** Each account/render version has one durable upload claim and a committed asset receipt.
 * Neither the receipt nor an uncertain provider outcome rolls back with a failed campaign. */
@Service
@RequiredArgsConstructor
public class MetaLibraryAssetImportService {
    private final MetaAccountService accountService;
    private final CreativeLibrarySourceClient source;
    private final MinioClient storage;
    private final AppStorageProperties storageProperties;
    private final MetaAssetUploadService uploads;
    private final MetaAssetRepository assets;
    private final MetaOperationJournal journal;

    @Transactional(propagation = Propagation.NOT_SUPPORTED)
    public MetaAssetEntity importAsset(UUID accountId, String owner, CreativeLibrarySourceClient.Descriptor descriptor) {
        MetaAccountEntity account = accountService.getForRemoteCall(accountId, owner);
        if (!accountId.equals(account.getId()) || !owner.equals(account.getOwnerUserId()))
            throw new IllegalArgumentException("Konto importu kreacji nie należy do bieżącego użytkownika.");
        var recovered = recover(account,owner,descriptor.selection(),descriptor.checksum());
        if (recovered.isPresent()) {
            if (!descriptor.equals(recovered.get().descriptor()))
                throw new IllegalStateException("Metadane kreacji różnią się od potwierdzonego importu.");
            return recovered.get().asset();
        }
        String path = storagePath(owner, descriptor);
        // Only an import without a journal entry needs source bytes. Existing uncertain
        // entries are rejected by recover before storage or provider access.
        try (var file = source.download(descriptor); var input = Files.newInputStream(file.path())) {
            storage.putObject(PutObjectArgs.builder().bucket(storageProperties.bucket()).object(path)
                    .stream(input, descriptor.sizeBytes(), -1).contentType(descriptor.mimeType()).build());
        } catch (Exception exception) {
            if (exception instanceof IllegalStateException state) throw state;
            throw new IllegalStateException("Nie udało się przygotować pliku kreacji do wysłania do Meta.");
        }
        String key = receiptKey(account, descriptor);
        String assetId = journal.performLibraryAssetImport(owner, accountId, key,
                Map.of("productId", descriptor.selection().productId().toString(),
                        "creativeId", descriptor.selection().creativeId().toString(),
                        "checksum", descriptor.checksum(), "sizeBytes", descriptor.sizeBytes(),
                        "mimeType", descriptor.mimeType(), "type", descriptor.type().name(),
                        "storagePath", path, "metaAccountId", account.getMetaAccountId()), () -> {
                    var request = new MetaAssetUploadFromStorageRequest(path, descriptor.originalFilename(),
                            descriptor.mimeType(), descriptor.sizeBytes(), descriptor.checksum());
                    MetaAssetEntity uploaded = uploads.uploadLibraryAsset(accountId, owner, account.getMetaAccountId(), request, descriptor.type());
                    requireReceipt(uploaded, account, owner, descriptor, path);
                    return uploaded.getId().toString();
                });
        MetaAssetEntity uploaded = assets.findByIdAndOwnerUserIdAndMetaAccountId(UUID.fromString(assetId), owner, accountId)
                .orElseThrow(() -> new IllegalStateException("Brakuje potwierdzonego powiązania kreacji z Meta."));
        requireReceipt(uploaded, account, owner, descriptor, path);
        return uploaded;
    }

    /** Used only for an already-pinned selection; absent proof means source validation is still required. */
    public Optional<Recovered> recover(MetaAccountEntity account, String owner,
                                       CreativeLibrarySourceClient.Selection selection, String checksum) {
        if (!owner.equals(account.getOwnerUserId())) throw new IllegalArgumentException("Konto importu nie należy do użytkownika.");
        if (checksum==null || !checksum.matches("[a-f0-9]{64}")) throw new IllegalStateException("Brakuje utrwalonej wersji kreacji.");
        var receipt=journal.completedLibraryImport(owner,account.getId(),receiptKey(account,selection.creativeId(),checksum));
        if(receipt.isEmpty()) return Optional.empty();
        var payload=receipt.get().payload();
        MetaAssetEntity uploaded;
        try {
            uploaded=assets.findByIdAndOwnerUserIdAndMetaAccountId(UUID.fromString(receipt.get().assetId()),owner,account.getId())
                    .orElseThrow(()->new IllegalStateException("Brakuje potwierdzonego powiązania kreacji z Meta."));
        } catch(IllegalArgumentException invalid) { throw new IllegalStateException("Dowód importu zawiera niepoprawne powiązanie kreacji."); }
        if(payload.size()!=8 || !payload.path("sizeBytes").isIntegralNumber() || !payload.path("sizeBytes").canConvertToLong()
                || payload.path("sizeBytes").longValue()<=0 || !payload.path("mimeType").isTextual()
                || !selection.productId().toString().equals(payload.path("productId").asText())
                || !selection.creativeId().toString().equals(payload.path("creativeId").asText())
                || !checksum.equals(payload.path("checksum").asText())
                || !account.getMetaAccountId().equals(payload.path("metaAccountId").asText()))
            throw new IllegalStateException("Dowód importu dotyczy innej wersji, produktu lub konta.");
        MetaAssetType type;
        try { type=MetaAssetType.valueOf(payload.path("type").asText()); }
        catch(IllegalArgumentException invalid) { throw new IllegalStateException("Dowód importu ma niepoprawny typ pliku."); }
        var descriptor=new CreativeLibrarySourceClient.Descriptor(selection,checksum,payload.path("sizeBytes").longValue(),
                payload.path("mimeType").asText(),type,uploaded.getOriginalFilename());
        String path=storagePath(owner,descriptor);
        if(!path.equals(payload.path("storagePath").asText())) throw new IllegalStateException("Dowód importu ma inne powiązanie pliku.");
        requireReceipt(uploaded,account,owner,descriptor,path);
        return Optional.of(new Recovered(descriptor,uploaded));
    }
    public record Recovered(CreativeLibrarySourceClient.Descriptor descriptor, MetaAssetEntity asset) {}
    static String receiptKey(MetaAccountEntity account, UUID creativeId, String checksum) {
        return "library:" + creativeId + ":" + checksum + ":" + account.getMetaAccountId();
    }

    static String receiptKey(MetaAccountEntity account, CreativeLibrarySourceClient.Descriptor descriptor) {
        return receiptKey(account,descriptor.selection().creativeId(),descriptor.checksum());
    }
    static String storagePath(String owner, CreativeLibrarySourceClient.Descriptor descriptor) {
        try {
            String scope = HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(owner.getBytes(StandardCharsets.UTF_8)));
            return "library/" + scope + "/" + descriptor.selection().productId() + "/" + descriptor.selection().creativeId()
                    + "/" + descriptor.checksum() + "/" + descriptor.originalFilename();
        } catch (java.security.NoSuchAlgorithmException impossible) { throw new IllegalStateException(impossible); }
    }
    private static void requireReceipt(MetaAssetEntity asset, MetaAccountEntity account, String owner,
                                       CreativeLibrarySourceClient.Descriptor descriptor, String path) {
        if (asset == null || !owner.equals(asset.getOwnerUserId()) || !account.getId().equals(asset.getMetaAccountId())
                || !account.getMetaAccountId().equals(asset.getUploadedMetaAccountId()) || asset.getStatus() != MetaAssetStatus.UPLOADED
                || !path.equals(asset.getStoragePath()) || !descriptor.checksum().equals(asset.getChecksum())
                || !Long.valueOf(descriptor.sizeBytes()).equals(asset.getSizeBytes()) || !descriptor.mimeType().equals(asset.getMimeType())
                || descriptor.type() != asset.getType()
                || (asset.getType() == MetaAssetType.IMAGE ? blank(asset.getMetaImageHash()) : blank(asset.getMetaVideoId())))
            throw new IllegalStateException("Meta nie potwierdziła wysłania tej wersji kreacji na wybrane konto.");
    }
    private static boolean blank(String text) { return text == null || text.isBlank(); }
}
