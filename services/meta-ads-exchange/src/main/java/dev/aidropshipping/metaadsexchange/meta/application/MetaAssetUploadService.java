package dev.aidropshipping.metaadsexchange.meta.application;

import com.facebook.ads.sdk.APIException;
import com.facebook.ads.sdk.AdImage;
import com.facebook.ads.sdk.AdVideo;
import io.minio.GetObjectArgs;
import io.minio.MinioClient;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import dev.aidropshipping.metaadsexchange.config.meta.MetaBusinessSdkProperties;
import dev.aidropshipping.metaadsexchange.config.storage.AppStorageProperties;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAccountEntity;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAssetEntity;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAssetRepository;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAssetStatus;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAssetType;
import dev.aidropshipping.metaadsexchange.meta.application.MetaAssetUploadValidator.ValidatedAssetUpload;
import dev.aidropshipping.metaadsexchange.web.dto.MetaAssetUploadFromStorageRequest;

import java.io.InputStream;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.nio.file.attribute.FileAttribute;
import java.nio.file.attribute.PosixFilePermission;
import java.nio.file.attribute.PosixFilePermissions;
import java.util.Set;
import java.util.UUID;

@Service
@Slf4j
@RequiredArgsConstructor
public class MetaAssetUploadService {

    private static final Set<PosixFilePermission> OWNER_ONLY_DIRECTORY_PERMISSIONS = Set.of(
            PosixFilePermission.OWNER_READ,
            PosixFilePermission.OWNER_WRITE,
            PosixFilePermission.OWNER_EXECUTE
    );
    private static final Set<PosixFilePermission> OWNER_ONLY_FILE_PERMISSIONS = Set.of(
            PosixFilePermission.OWNER_READ,
            PosixFilePermission.OWNER_WRITE
    );
    private static final FileAttribute<Set<PosixFilePermission>> OWNER_ONLY_DIRECTORY_ATTRIBUTES =
            PosixFilePermissions.asFileAttribute(OWNER_ONLY_DIRECTORY_PERMISSIONS);
    private static final FileAttribute<Set<PosixFilePermission>> OWNER_ONLY_FILE_ATTRIBUTES =
            PosixFilePermissions.asFileAttribute(OWNER_ONLY_FILE_PERMISSIONS);

    private final MetaAccountService accountService;
    private final MetaAssetRepository assetRepository;
    private final MetaApiContextFactory contextFactory;
    private final MetaBusinessSdkProperties metaProperties;
    private final AppStorageProperties storageProperties;
    private final MinioClient minioClient;
    private final MetaApiRateLimiter rateLimiter;

    @Transactional
    public MetaAssetEntity uploadImage(UUID accountId, String ownerUserId, MetaAssetUploadFromStorageRequest request) {
        return upload(accountId, ownerUserId, request, MetaAssetType.IMAGE);
    }

    @Transactional
    public MetaAssetEntity uploadVideo(UUID accountId, String ownerUserId, MetaAssetUploadFromStorageRequest request) {
        return upload(accountId, ownerUserId, request, MetaAssetType.VIDEO);
    }

    @Transactional
    public MetaAssetEntity ensureUploadedForAccount(MetaAccountEntity account, String ownerUserId, UUID sourceAssetId) {
        MetaAssetEntity source = assetRepository.findByIdAndOwnerUserId(sourceAssetId, ownerUserId)
                .orElseThrow(() -> new MetaResourceNotFoundException("Meta asset not found: " + sourceAssetId));
        if (source.getMetaAccountId().equals(account.getId()) && reusableForAccount(source, account)) {
            return source;
        }
        return materializeSourceAssetForAccount(account, ownerUserId, source);
    }

    private MetaAssetEntity materializeSourceAssetForAccount(MetaAccountEntity account, String ownerUserId, MetaAssetEntity source) {
        return assetRepository.findFirstByOwnerUserIdAndMetaAccountIdAndStoragePathAndUploadedMetaAccountIdOrderByCreatedAtDesc(
                        ownerUserId,
                        account.getId(),
                        source.getStoragePath(),
                        account.getMetaAccountId()
                )
                .filter(existing -> reusableForAccount(existing, account))
                .orElseGet(() -> upload(account.getId(), ownerUserId, new MetaAssetUploadFromStorageRequest(
                        source.getStoragePath(),
                        source.getOriginalFilename(),
                        source.getMimeType(),
                        source.getSizeBytes(),
                        source.getChecksum()
                ), source.getType()));
    }

    @Transactional(propagation = org.springframework.transaction.annotation.Propagation.REQUIRES_NEW)
    public MetaAssetEntity uploadLibraryAsset(UUID accountId, String ownerUserId, String expectedMetaAccountId,
                                             MetaAssetUploadFromStorageRequest request, MetaAssetType type) {
        if (expectedMetaAccountId == null || expectedMetaAccountId.isBlank())
            throw new IllegalArgumentException("Expected Meta account is required for library import");
        return upload(accountId, ownerUserId, request, type, expectedMetaAccountId);
    }

    private MetaAssetEntity upload(UUID accountId, String ownerUserId, MetaAssetUploadFromStorageRequest request,
                                   MetaAssetType type) {
        return upload(accountId, ownerUserId, request, type, null);
    }

    private MetaAssetEntity upload(UUID accountId, String ownerUserId, MetaAssetUploadFromStorageRequest request,
                                   MetaAssetType type, String expectedMetaAccountId) {
        if (!metaProperties.writeEnabled()) {
            throw new IllegalStateException("Meta write operations are disabled");
        }
        ValidatedAssetUpload validated = MetaAssetUploadValidator.validateRequest(request, type);
        MetaAccountEntity account = accountService.getForRemoteCall(accountId, ownerUserId);
        if (expectedMetaAccountId != null && !expectedMetaAccountId.equals(account.getMetaAccountId()))
            throw new IllegalStateException("Meta account changed while preparing the library asset");
        MetaAssetEntity asset = assetRepository.save(MetaAssetEntity.create(MetaAssetEntity.MetaAssetCreation.builder()
                .ownerUserId(ownerUserId)
                .metaAccountId(account.getId())
                .storagePath(validated.storagePath())
                .originalFilename(validated.originalFilename())
                .mimeType(validated.mimeType())
                .sizeBytes(validated.sizeBytes())
                .checksum(validated.checksum())
                .type(type)
                .build()));

        Path tempDirectory = null;
        Path tempFile = null;
        try {
            tempDirectory = createSecureUploadDirectory();
            tempFile = createSecureUploadFile(tempDirectory, safeFilename(validated.originalFilename(), type));
            try (InputStream inputStream = minioClient.getObject(GetObjectArgs.builder()
                    .bucket(storageProperties.bucket())
                    .object(validated.storagePath())
                    .build())) {
                Files.copy(inputStream, tempFile, StandardCopyOption.REPLACE_EXISTING);
            }
            MetaAssetUploadValidator.validateDownloadedFile(tempFile, validated);
            java.io.File uploadFile = tempFile.toFile();

            // Like every other launch write, the upload waits for a local permit instead of failing the whole launch
            // (launch reads can empty the local bucket right before the upload).
            if (type == MetaAssetType.IMAGE) {
                AdImage image = rateLimiter.callWithLocalWait(account, "asset.image.upload", () -> contextFactory.adAccountFor(account)
                        .createAdImage()
                        .addUploadFile("filename", uploadFile)
                        .execute());
                asset.markUploaded(image.getFieldHash(), null, account.getMetaAccountId());
            } else {
                AdVideo video = rateLimiter.callWithLocalWait(account, "asset.video.upload", () -> contextFactory.adAccountFor(account)
                        .createAdVideo()
                        .setSource(uploadFile)
                        .setTitle(validated.originalFilename())
                        .execute());
                asset.markUploaded(null, video.getFieldId() != null ? video.getFieldId() : video.getId(), account.getMetaAccountId());
            }
        } catch (MetaApiRateLimitException exception) {
            throw exception;
        } catch (APIException exception) {
            asset.markFailed(exception.getMessage());
        } catch (Exception exception) {
            asset.markFailed(exception.getMessage());
        } finally {
            deleteTempPath(tempFile);
            deleteTempPath(tempDirectory);
        }

        return assetRepository.save(asset);
    }

    private static boolean reusableForAccount(MetaAssetEntity asset, MetaAccountEntity account) {
        if (asset.getStatus() != MetaAssetStatus.UPLOADED
                || !account.getMetaAccountId().equals(asset.getUploadedMetaAccountId())) {
            return false;
        }
        if (asset.getType() == MetaAssetType.IMAGE) {
            return hasText(asset.getMetaImageHash());
        }
        return asset.getType() == MetaAssetType.VIDEO && hasText(asset.getMetaVideoId());
    }

    private static boolean hasText(String value) {
        return value != null && !value.isBlank();
    }

    private static String safeFilename(String filename, MetaAssetType type) {
        if (filename != null && !filename.isBlank()) {
            return filename.replaceAll("[^a-zA-Z0-9._-]", "_");
        }
        return type == MetaAssetType.IMAGE ? "image" : "video";
    }

    private Path createSecureUploadDirectory() throws IOException {
        Path baseDirectory = storageProperties.tempDirectory() != null
                ? storageProperties.tempDirectory()
                : Path.of("build", "tmp", "meta-assets");
        Path normalizedBaseDirectory = baseDirectory.toAbsolutePath().normalize();
        ensureSecureDirectory(normalizedBaseDirectory);

        Path uploadDirectory = normalizedBaseDirectory.resolve(UUID.randomUUID().toString());
        try {
            return Files.createDirectory(uploadDirectory, OWNER_ONLY_DIRECTORY_ATTRIBUTES);
        } catch (UnsupportedOperationException _) {
            Path createdDirectory = Files.createDirectory(uploadDirectory);
            restrictDirectoryAccess(createdDirectory);
            return createdDirectory;
        }
    }

    private static Path createSecureUploadFile(Path directory, String filename) throws IOException {
        Path uploadFile = directory.resolve("asset-" + UUID.randomUUID() + "-" + filename);
        try {
            return Files.createFile(uploadFile, OWNER_ONLY_FILE_ATTRIBUTES);
        } catch (UnsupportedOperationException _) {
            Path createdFile = Files.createFile(uploadFile);
            restrictFileAccess(createdFile);
            return createdFile;
        }
    }

    private static void ensureSecureDirectory(Path directory) throws IOException {
        Files.createDirectories(directory);
        try {
            Files.setPosixFilePermissions(directory, OWNER_ONLY_DIRECTORY_PERMISSIONS);
        } catch (UnsupportedOperationException _) {
            restrictDirectoryAccess(directory);
        }
    }

    private static void restrictDirectoryAccess(Path directory) throws IOException {
        boolean readableForEveryoneCleared = directory.toFile().setReadable(false, false);
        boolean readableForOwnerSet = directory.toFile().setReadable(true, true);
        boolean writableForEveryoneCleared = directory.toFile().setWritable(false, false);
        boolean writableForOwnerSet = directory.toFile().setWritable(true, true);
        boolean executableForEveryoneCleared = directory.toFile().setExecutable(false, false);
        boolean executableForOwnerSet = directory.toFile().setExecutable(true, true);
        if (!readableForEveryoneCleared || !readableForOwnerSet
                || !writableForEveryoneCleared || !writableForOwnerSet
                || !executableForEveryoneCleared || !executableForOwnerSet) {
            throw new IOException("Cannot restrict permissions for directory " + directory);
        }
    }

    private static void restrictFileAccess(Path file) throws IOException {
        boolean readableForEveryoneCleared = file.toFile().setReadable(false, false);
        boolean readableForOwnerSet = file.toFile().setReadable(true, true);
        boolean writableForEveryoneCleared = file.toFile().setWritable(false, false);
        boolean writableForOwnerSet = file.toFile().setWritable(true, true);
        boolean executableForEveryoneCleared = file.toFile().setExecutable(false, false);
        if (!readableForEveryoneCleared || !readableForOwnerSet
                || !writableForEveryoneCleared || !writableForOwnerSet
                || !executableForEveryoneCleared) {
            throw new IOException("Cannot restrict permissions for file " + file);
        }
    }

    private static void deleteTempPath(Path path) {
        if (path == null) {
            return;
        }
        try {
            Files.deleteIfExists(path);
        } catch (Exception exception) {
            log.debug("Could not delete temporary Meta asset path {}", path, exception);
        }
    }
}
