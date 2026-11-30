package dev.aidropshipping.metaadsexchange.meta.application;

import com.facebook.ads.sdk.APIException;
import com.facebook.ads.sdk.AdAccount;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import dev.aidropshipping.metaadsexchange.automation.application.AlertService;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAccountEntity;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAccountRepository;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAccountStatus;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAccountTokenStatus;
import dev.aidropshipping.metaadsexchange.web.dto.MetaAccountCreateRequest;
import dev.aidropshipping.metaadsexchange.web.dto.MetaAccountUpdateRequest;

import java.util.List;
import java.util.UUID;

@Service
@RequiredArgsConstructor
@Slf4j
public class MetaAccountService {

    private final MetaAccountRepository repository;
    private final MetaTokenEncryptionService encryptionService;
    private final MetaApiContextFactory contextFactory;
    private final AlertService alertService;
    private final MetaApiRateLimiter rateLimiter;

    @Transactional
    public MetaAccountEntity create(String ownerUserId, MetaAccountCreateRequest request) {
        MetaAccountEntity.MetaAccountCreation creation = MetaAccountEntity.MetaAccountCreation.builder()
                .ownerUserId(ownerUserId)
                .name(requireText(request.name(), "name"))
                .metaAccountId(requireText(request.metaAccountId(), "metaAccountId"))
                .businessId(request.businessId())
                .currency(request.currency())
                .timezone(request.timezone())
                .pixelId(request.pixelId())
                .pageId(request.pageId())
                .encryptedAccessToken(encryptionService.encrypt(request.accessToken()))
                .build();

        MetaAccountEntity account = repository.findByOwnerUserIdAndMetaAccountId(
                        ownerUserId,
                        normalizeMetaAccountId(request.metaAccountId())
                )
                .map(existing -> {
                    existing.updateCredentials(creation);
                    return existing;
                })
                .orElseGet(() -> MetaAccountEntity.create(creation));
        return repository.save(account);
    }

    @Transactional
    public MetaAccountEntity update(UUID id, String ownerUserId, MetaAccountUpdateRequest request) {
        MetaAccountEntity account = getOwned(id, ownerUserId);
        String normalizedMetaAccountId = normalizeMetaAccountId(request.metaAccountId());
        repository.findByOwnerUserIdAndMetaAccountId(ownerUserId, normalizedMetaAccountId)
                .filter(existing -> !existing.getId().equals(id))
                .ifPresent(existing -> {
                    throw new IllegalArgumentException("Meta account already exists: " + normalizedMetaAccountId);
                });

        String encryptedAccessToken = hasText(request.accessToken())
                ? encryptionService.encrypt(request.accessToken().trim())
                : account.getEncryptedAccessToken();
        MetaAccountEntity.MetaAccountCreation creation = MetaAccountEntity.MetaAccountCreation.builder()
                .ownerUserId(ownerUserId)
                .name(requireText(request.name(), "name"))
                .metaAccountId(normalizedMetaAccountId)
                .businessId(request.businessId())
                .currency(request.currency())
                .timezone(request.timezone())
                .pixelId(request.pixelId())
                .pageId(request.pageId())
                .encryptedAccessToken(encryptedAccessToken)
                .build();

        account.updateCredentials(creation);
        return repository.save(account);
    }

    @Transactional(readOnly = true)
    public List<MetaAccountEntity> list(String ownerUserId) {
        return repository.findAllByOwnerUserIdAndStatusNot(ownerUserId, MetaAccountStatus.INACTIVE);
    }

    @Transactional(readOnly = true)
    public MetaAccountEntity get(UUID id, String ownerUserId) {
        return getOwned(id, ownerUserId);
    }

    @Transactional(readOnly = true)
    public MetaAccountEntity getForRemoteCall(UUID id, String ownerUserId) {
        MetaAccountEntity account = getOwned(id, ownerUserId);
        requireUsableForRemoteCall(account);
        return account;
    }

    /** Hold configuration stable until the worker's launch transaction finishes. */
    @Transactional(propagation = org.springframework.transaction.annotation.Propagation.MANDATORY)
    public MetaAccountEntity getForLaunchExecution(UUID id, String ownerUserId) {
        var account = repository.findForLaunchResolution(id, ownerUserId)
                .orElseThrow(() -> new MetaResourceNotFoundException("Meta account not found: " + id));
        requireUsableForRemoteCall(account);
        return account;
    }

    @Transactional
    public MetaAccountEntity healthCheck(UUID id, String ownerUserId) {
        return checkAndSave(getOwned(id, ownerUserId));
    }

    @Transactional
    public MetaAccountEntity healthCheck(MetaAccountEntity account) {
        return checkAndSave(account);
    }

    @Transactional
    public void deactivate(UUID id, String ownerUserId) {
        MetaAccountEntity account = getOwned(id, ownerUserId);
        account.deactivate();
        repository.save(account);
    }

    private MetaAccountEntity checkAndSave(MetaAccountEntity account) {
        try {
            AdAccount fetched = rateLimiter.call(account, "account.health-check", () -> contextFactory.adAccountFor(account)
                    .get()
                    .requestNameField()
                    .requestCurrencyField()
                    .requestTimezoneNameField()
                    .execute());
            account.markHealthValid(
                    fetched.getFieldName(),
                    fetched.getFieldCurrency(),
                    fetched.getFieldTimezoneName()
            );
        } catch (MetaApiRateLimitException exception) {
            throw exception;
        } catch (APIException exception) {
            MetaApiErrorClassifier.MetaApiFailure failure = MetaApiErrorClassifier.classify(exception);
            log.warn(
                    "Meta account health-check failed accountId={} metaAccountId={} failureCode={} metaCode={} metaSubcode={} fbtraceId={} advice={} payload={}",
                    account.getId(),
                    account.getMetaAccountId(),
                    failure.code(),
                    failure.metaCode(),
                    failure.metaSubcode(),
                    failure.fbTraceId(),
                    failure.advice(),
                    failure.payload()
            );
            account.markHealthFailed(resolveTokenStatus(exception), exception.getMessage());
            alertService.accountHealthFailed(account);
        } catch (RuntimeException exception) {
            account.markHealthFailed(MetaAccountTokenStatus.INVALID, exception.getMessage());
            alertService.accountHealthFailed(account);
        }
        return repository.save(account);
    }

    private MetaAccountEntity getOwned(UUID id, String ownerUserId) {
        return repository.findByIdAndOwnerUserId(id, ownerUserId)
                .orElseThrow(() -> new MetaResourceNotFoundException("Meta account not found: " + id));
    }

    private static void requireUsableForRemoteCall(MetaAccountEntity account) {
        if (account.getStatus() == MetaAccountStatus.INACTIVE) {
            throw new MetaAdAccountNotConfiguredException();
        }
        if (account.getStatus() == MetaAccountStatus.ERROR) {
            throw new IllegalStateException("Meta account is not usable for remote calls. "
                    + "Update the access token or run health-check after fixing permissions. "
                    + "tokenStatus=" + account.getTokenStatus());
        }
    }

    private static MetaAccountTokenStatus resolveTokenStatus(APIException exception) {
        String code = MetaApiErrorClassifier.classify(exception).code();
        if ("META_PERMISSION_MISSING".equals(code) || "META_API_ACCESS_BLOCKED".equals(code)) {
            return MetaAccountTokenStatus.PERMISSION_MISSING;
        }
        return MetaAccountTokenStatus.INVALID;
    }

    private static String requireText(String value, String fieldName) {
        if (value == null || value.isBlank()) {
            throw new IllegalArgumentException(fieldName + " is required");
        }
        return value.trim();
    }

    private static String normalizeMetaAccountId(String value) {
        String normalized = requireText(value, "metaAccountId");
        normalized = normalized.replaceAll("\\s+", "");
        return normalized.startsWith("act_") ? normalized : "act_" + normalized;
    }

    private static boolean hasText(String value) {
        return value != null && !value.isBlank();
    }
}
