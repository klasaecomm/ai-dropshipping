package dev.aidropshipping.metaadsexchange.meta.application;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAccountEntity;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAudienceEntity;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAudienceRepository;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAudienceType;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAudienceUserUploadEntity;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAudienceUserUploadRepository;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaOperationStatus;
import dev.aidropshipping.metaadsexchange.web.dto.MetaAudienceUserUploadRequest;
import dev.aidropshipping.metaadsexchange.web.dto.MetaAudienceUpdateRequest;
import dev.aidropshipping.metaadsexchange.web.dto.MetaCustomAudienceCreateRequest;
import dev.aidropshipping.metaadsexchange.web.dto.MetaLookalikeAudienceBatchCreateRequest;
import dev.aidropshipping.metaadsexchange.web.dto.MetaLookalikeAudienceCreateRequest;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;

@Service
@RequiredArgsConstructor
public class MetaAudienceService {

    private static final java.math.BigDecimal DEFAULT_LOOKALIKE_RATIO = java.math.BigDecimal.valueOf(0.01);
    private static final java.math.BigDecimal MAX_LOOKALIKE_RATIO = java.math.BigDecimal.valueOf(0.20);

    private final MetaAccountService accountService;
    private final MetaTokenEncryptionService encryptionService;
    private final MetaAudienceRepository audienceRepository;
    private final MetaAudienceUserUploadRepository uploadRepository;
    private final MetaGraphApiClient graphApiClient;
    private final ObjectMapper objectMapper;

    @Transactional(readOnly = true)
    public List<MetaAudienceEntity> list(UUID accountId, String ownerUserId) {
        accountService.get(accountId, ownerUserId);
        return audienceRepository.findAllByOwnerUserIdAndMetaAccountIdOrderByCreatedAtDesc(ownerUserId, accountId);
    }

    @Transactional
    public MetaAudienceEntity createCustom(UUID accountId, String ownerUserId, MetaCustomAudienceCreateRequest request) {
        if (request == null) {
            throw new IllegalArgumentException("request is required");
        }
        MetaAccountEntity account = accountService.getForRemoteCall(accountId, ownerUserId);
        String name = requireText(request.name(), "name");
        String subtype = normalizedOptional(request.subtype(), "CUSTOM");
        if (!"CUSTOM".equals(subtype)) {
            throw new IllegalArgumentException("subtype must be CUSTOM for customer-file audiences");
        }
        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("name", name);
        payload.put("subtype", subtype);
        payload.put("customer_file_source", normalizedOptional(request.customerFileSource(), "USER_PROVIDED_ONLY"));
        putIfText(payload, "description", request.description());
        if (request.retentionDays() != null) {
            if (request.retentionDays() <= 0) {
                throw new IllegalArgumentException("retentionDays must be positive");
            }
            payload.put("retention_days", request.retentionDays());
        }

        MetaAudienceEntity audience = audienceRepository.save(MetaAudienceEntity.pending(
                ownerUserId,
                accountId,
                name,
                request.description(),
                MetaAudienceType.CUSTOM,
                subtype,
                null,
                null,
                null,
                request.retentionDays(),
                toJson(payload)
        ));
        sendAudienceCreate(account, audience, payload);
        return audienceRepository.save(audience);
    }

    @Transactional
    public List<MetaAudienceEntity> createLookalikeBatch(
            UUID accountId,
            String ownerUserId,
            MetaLookalikeAudienceBatchCreateRequest request
    ) {
        if (request == null) {
            throw new IllegalArgumentException("request is required");
        }
        String namePrefix = requireText(request.namePrefix(), "namePrefix");
        String originAudienceId = requireText(request.originAudienceId(), "originAudienceId");
        List<String> countries = normalizedCountries(request.countries());
        java.math.BigDecimal ratio = lookalikeRatio(request.ratio());
        MetaAccountEntity account = accountService.getForRemoteCall(accountId, ownerUserId);
        return countries.stream()
                .map(country -> createLookalikeInternal(account, accountId, ownerUserId, new MetaLookalikeAudienceCreateRequest(
                        namePrefix + " " + country,
                        originAudienceId,
                        country,
                        ratio
                )))
                .toList();
    }

    @Transactional
    public MetaAudienceEntity createLookalike(UUID accountId, String ownerUserId, MetaLookalikeAudienceCreateRequest request) {
        if (request == null) {
            throw new IllegalArgumentException("request is required");
        }
        MetaAccountEntity account = accountService.getForRemoteCall(accountId, ownerUserId);
        return createLookalikeInternal(account, accountId, ownerUserId, request);
    }

    private MetaAudienceEntity createLookalikeInternal(MetaAccountEntity account, UUID accountId, String ownerUserId,
                                                       MetaLookalikeAudienceCreateRequest request) {
        String name = requireText(request.name(), "name");
        String originAudienceId = requireText(request.originAudienceId(), "originAudienceId");
        String country = countryCode(request.country());
        java.math.BigDecimal ratio = lookalikeRatio(request.ratio());
        Map<String, Object> lookalikeSpec = new LinkedHashMap<>();
        lookalikeSpec.put("type", "similarity");
        lookalikeSpec.put("country", country);
        lookalikeSpec.put("ratio", ratio);

        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("name", name);
        payload.put("subtype", "LOOKALIKE");
        payload.put("origin_audience_id", originAudienceId);
        payload.put("lookalike_spec", lookalikeSpec);

        MetaAudienceEntity audience = audienceRepository.save(MetaAudienceEntity.pending(
                ownerUserId,
                accountId,
                name,
                null,
                MetaAudienceType.LOOKALIKE,
                "LOOKALIKE",
                originAudienceId,
                country,
                ratio,
                null,
                toJson(payload)
        ));
        sendAudienceCreate(account, audience, payload);
        return audienceRepository.save(audience);
    }

    @Transactional
    public MetaAudienceEntity update(UUID accountId, String ownerUserId, String audienceId, MetaAudienceUpdateRequest request) {
        if (request == null) {
            throw new IllegalArgumentException("request is required");
        }
        MetaAccountEntity account = accountService.getForRemoteCall(accountId, ownerUserId);
        MetaAudienceEntity audience = localAudience(accountId, ownerUserId, audienceId);
        if (audience.getStatus() == MetaOperationStatus.DELETED) {
            throw new IllegalArgumentException("audience is deleted");
        }
        Map<String, Object> payload = updatePayload(request);
        if (payload.isEmpty()) {
            throw new IllegalArgumentException("at least one update field is required");
        }
        audience.updateRequested(
                (String) payload.getOrDefault("name", audience.getName()),
                (String) payload.getOrDefault("description", audience.getDescription()),
                (Integer) payload.getOrDefault("retention_days", audience.getRetentionDays()),
                toJson(payload)
        );
        try {
            String response = graphApiClient.post(
                    account,
                    "audience.update",
                    "/" + audience.getMetaAudienceId(),
                    encryptionService.decrypt(account.getEncryptedAccessToken()),
                    payload
            );
            audience.updated(response);
        } catch (RuntimeException exception) {
            audience.failed(exception.getMessage());
        }
        return audienceRepository.save(audience);
    }

    @Transactional
    public MetaAudienceEntity delete(UUID accountId, String ownerUserId, String audienceId) {
        MetaAccountEntity account = accountService.getForRemoteCall(accountId, ownerUserId);
        MetaAudienceEntity audience = localAudience(accountId, ownerUserId, audienceId);
        try {
            String response = graphApiClient.delete(
                    account,
                    "audience.delete",
                    "/" + audience.getMetaAudienceId(),
                    encryptionService.decrypt(account.getEncryptedAccessToken())
            );
            audience.deleted(response);
        } catch (RuntimeException exception) {
            audience.failed(exception.getMessage());
        }
        return audienceRepository.save(audience);
    }

    @Transactional
    public MetaAudienceEntity sync(UUID accountId, String ownerUserId, String audienceId) {
        MetaAccountEntity account = accountService.getForRemoteCall(accountId, ownerUserId);
        MetaAudienceEntity audience = localAudience(accountId, ownerUserId, audienceId);
        try {
            String response = graphApiClient.get(
                    account,
                    "audience.sync",
                    "/" + audience.getMetaAudienceId(),
                    encryptionService.decrypt(account.getEncryptedAccessToken()),
                    Map.of("fields", "id,name,subtype,operation_status,delivery_status,approximate_count")
            );
            JsonNode node = objectMapper.readTree(response);
            audience.synced(
                    text(node.get("name")),
                    text(node.get("subtype")),
                    compactJson(node.get("operation_status")),
                    compactJson(node.get("delivery_status")),
                    longValue(node.get("approximate_count")),
                    response
            );
        } catch (Exception exception) {
            audience.failed(exception.getMessage());
        }
        return audienceRepository.save(audience);
    }

    @Transactional
    public MetaAudienceUserUploadEntity uploadUsers(UUID accountId, String ownerUserId, String audienceId,
                                                    MetaAudienceUserUploadRequest request) {
        if (request == null) {
            throw new IllegalArgumentException("request is required");
        }
        MetaAccountEntity account = accountService.getForRemoteCall(accountId, ownerUserId);
        if (request.schema() == null || request.schema().isEmpty()) {
            throw new IllegalArgumentException("schema is required");
        }
        if (request.data() == null || request.data().isEmpty()) {
            throw new IllegalArgumentException("data is required");
        }
        List<String> schema = normalizedSchema(request.schema());
        List<List<String>> hashedRows = MetaUserDataHasher.audienceRows(request.schema(), request.data());
        Map<String, Object> payload = Map.of(
                "payload", Map.of(
                        "schema", schema,
                        "data", hashedRows
                )
        );
        MetaAudienceUserUploadEntity upload = uploadRepository.save(MetaAudienceUserUploadEntity.pending(
                ownerUserId,
                accountId,
                requireText(audienceId, "audienceId"),
                String.join(",", schema),
                hashedRows.size()
        ));
        try {
            String response = graphApiClient.post(
                    account,
                    "audience.users.upload",
                    "/" + audienceId + "/users",
                    encryptionService.decrypt(account.getEncryptedAccessToken()),
                    payload
            );
            upload.sent(response);
        } catch (RuntimeException exception) {
            upload.failed(exception.getMessage());
        }
        return uploadRepository.save(upload);
    }

    private void sendAudienceCreate(MetaAccountEntity account, MetaAudienceEntity audience, Map<String, Object> payload) {
        try {
            String response = graphApiClient.post(
                    account,
                    "audience.create",
                    "/" + account.getMetaAccountId() + "/customaudiences",
                    encryptionService.decrypt(account.getEncryptedAccessToken()),
                    payload
            );
            audience.sent(graphApiClient.idFrom(response), response);
        } catch (RuntimeException exception) {
            audience.failed(exception.getMessage());
        }
    }

    private MetaAudienceEntity localAudience(UUID accountId, String ownerUserId, String audienceId) {
        String metaAudienceId = requireText(audienceId, "audienceId");
        return audienceRepository.findByOwnerUserIdAndMetaAccountIdAndMetaAudienceId(ownerUserId, accountId, metaAudienceId)
                .orElseThrow(() -> new IllegalArgumentException("Audience not found: " + metaAudienceId));
    }

    private Map<String, Object> updatePayload(MetaAudienceUpdateRequest request) {
        Map<String, Object> payload = new LinkedHashMap<>();
        if (hasText(request.name())) {
            payload.put("name", request.name().trim());
        }
        if (request.description() != null) {
            payload.put("description", request.description().trim());
        }
        if (request.retentionDays() != null) {
            if (request.retentionDays() <= 0) {
                throw new IllegalArgumentException("retentionDays must be positive");
            }
            payload.put("retention_days", request.retentionDays());
        }
        return payload;
    }

    private String toJson(Object value) {
        try {
            return objectMapper.writeValueAsString(value);
        } catch (JsonProcessingException exception) {
            return "{}";
        }
    }

    private String compactJson(JsonNode node) throws JsonProcessingException {
        if (node == null || node.isNull()) {
            return null;
        }
        if (node.isTextual()) {
            return node.asText();
        }
        return objectMapper.writeValueAsString(node);
    }

    private static String text(JsonNode node) {
        return node != null && !node.isNull() ? node.asText() : null;
    }

    private static Long longValue(JsonNode node) {
        return node != null && node.canConvertToLong() ? node.asLong() : null;
    }

    private static void putIfText(Map<String, Object> target, String key, String value) {
        if (hasText(value)) {
            target.put(key, value);
        }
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

    private static String normalizedOptional(String value, String fallback) {
        if (!hasText(value)) {
            return fallback;
        }
        return value.trim().toUpperCase(Locale.ROOT);
    }

    private static String countryCode(String value) {
        String country = requireText(value, "country").toUpperCase(Locale.ROOT);
        if (!country.matches("[A-Z]{2}")) {
            throw new IllegalArgumentException("country must be an ISO 3166-1 alpha-2 code");
        }
        return country;
    }

    private static List<String> normalizedCountries(List<String> countries) {
        if (countries == null || countries.isEmpty()) {
            throw new IllegalArgumentException("countries are required");
        }
        List<String> normalized = countries.stream()
                .map(MetaAudienceService::countryCode)
                .distinct()
                .toList();
        if (normalized.isEmpty()) {
            throw new IllegalArgumentException("countries are required");
        }
        return normalized;
    }

    private static java.math.BigDecimal lookalikeRatio(java.math.BigDecimal value) {
        java.math.BigDecimal ratio = value != null ? value : DEFAULT_LOOKALIKE_RATIO;
        if (ratio.compareTo(java.math.BigDecimal.ZERO) <= 0 || ratio.compareTo(MAX_LOOKALIKE_RATIO) > 0) {
            throw new IllegalArgumentException("ratio must be greater than 0 and no more than 0.20");
        }
        return ratio;
    }

    private static List<String> normalizedSchema(List<String> schema) {
        return schema.stream()
                .map(field -> requireText(field, "schema field"))
                .map(MetaUserDataHasher::normalizeAudienceSchemaField)
                .toList();
    }
}
