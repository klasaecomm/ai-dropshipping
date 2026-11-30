package dev.aidropshipping.metaadsexchange.meta.application;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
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

import java.math.BigDecimal;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class MetaAudienceServiceTests {

    private static final UUID ACCOUNT_ID = UUID.fromString("27412a67-648b-4aaa-b12d-53d5a195810d");

    private final MetaAccountService accountService = mock(MetaAccountService.class);
    private final MetaTokenEncryptionService encryptionService = mock(MetaTokenEncryptionService.class);
    private final MetaAudienceRepository audienceRepository = mock(MetaAudienceRepository.class);
    private final MetaAudienceUserUploadRepository uploadRepository = mock(MetaAudienceUserUploadRepository.class);
    private final MetaGraphApiClient graphApiClient = mock(MetaGraphApiClient.class);
    private final ObjectMapper objectMapper = new ObjectMapper().findAndRegisterModules();
    private final MetaAudienceService service = new MetaAudienceService(
            accountService,
            encryptionService,
            audienceRepository,
            uploadRepository,
            graphApiClient,
            objectMapper
    );

    @BeforeEach
    void delegateRateLimitedGraphApiCallsToLegacyMockMethods() {
        when(graphApiClient.post(any(MetaAccountEntity.class), anyString(), anyString(), anyString(), any()))
                .thenAnswer(invocation -> graphApiClient.post(
                        invocation.getArgument(2),
                        invocation.getArgument(3),
                        invocation.getArgument(4)
                ));
        when(graphApiClient.get(any(MetaAccountEntity.class), anyString(), anyString(), anyString(), any()))
                .thenAnswer(invocation -> graphApiClient.get(
                        invocation.getArgument(2),
                        invocation.getArgument(3),
                        invocation.getArgument(4)
                ));
        when(graphApiClient.delete(any(MetaAccountEntity.class), anyString(), anyString(), anyString()))
                .thenAnswer(invocation -> graphApiClient.delete(
                        invocation.getArgument(2),
                        invocation.getArgument(3)
                ));
    }

    @Test
    void rejectsMissingCustomAudienceRequestBeforeResolvingAccount() {
        assertThatThrownBy(() -> service.createCustom(ACCOUNT_ID, "user-1", null))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("request is required");

        verify(accountService, never()).getForRemoteCall(any(), any());
        verify(audienceRepository, never()).save(any());
        verify(graphApiClient, never()).post(any(), any(), any());
    }

    @Test
    void rejectsMissingLookalikeAudienceRequestBeforeResolvingAccount() {
        assertThatThrownBy(() -> service.createLookalike(ACCOUNT_ID, "user-1", null))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("request is required");

        verify(accountService, never()).getForRemoteCall(any(), any());
        verify(audienceRepository, never()).save(any());
        verify(graphApiClient, never()).post(any(), any(), any());
    }

    @Test
    void rejectsMissingAudienceUserUploadRequestBeforeResolvingAccount() {
        assertThatThrownBy(() -> service.uploadUsers(ACCOUNT_ID, "user-1", "audience-1", null))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("request is required");

        verify(accountService, never()).getForRemoteCall(any(), any());
        verify(uploadRepository, never()).save(any());
        verify(graphApiClient, never()).post(any(), any(), any());
    }

    @Test
    void createsCustomAudienceThroughMetaAdAccountCustomAudiencesEdge() {
        setupCommonMocks();
        when(graphApiClient.post(any(), any(), any())).thenReturn("{\"id\":\"audience-1\"}");
        when(graphApiClient.idFrom("{\"id\":\"audience-1\"}")).thenReturn("audience-1");

        MetaAudienceEntity audience = service.createCustom(ACCOUNT_ID, "user-1",
                new MetaCustomAudienceCreateRequest("Buyers", "Recent buyers", null, 180, null));

        ArgumentCaptor<Map<String, Object>> payload = ArgumentCaptor.captor();
        verify(graphApiClient).post(eq("/act_123/customaudiences"), eq("access-token"), payload.capture());
        assertThat(payload.getValue())
                .containsEntry("name", "Buyers")
                .containsEntry("subtype", "CUSTOM")
                .containsEntry("customer_file_source", "USER_PROVIDED_ONLY")
                .containsEntry("retention_days", 180);
        assertThat(audience.getAudienceType()).isEqualTo(MetaAudienceType.CUSTOM);
        assertThat(audience.getMetaAudienceId()).isEqualTo("audience-1");
        assertThat(audience.getStatus()).isEqualTo(MetaOperationStatus.SENT);
    }

    @Test
    void createsLookalikeAudienceWithOriginAudienceAndCountrySpec() {
        setupCommonMocks();
        when(graphApiClient.post(any(), any(), any())).thenReturn("{\"id\":\"lla-1\"}");
        when(graphApiClient.idFrom("{\"id\":\"lla-1\"}")).thenReturn("lla-1");

        MetaAudienceEntity audience = service.createLookalike(ACCOUNT_ID, "user-1",
                new MetaLookalikeAudienceCreateRequest("DE LLA", "audience-1", " de ", BigDecimal.valueOf(0.03)));

        ArgumentCaptor<Map<String, Object>> payload = ArgumentCaptor.captor();
        verify(graphApiClient).post(eq("/act_123/customaudiences"), eq("access-token"), payload.capture());
        JsonNode root = objectMapper.valueToTree(payload.getValue());
        assertThat(root.get("subtype").asText()).isEqualTo("LOOKALIKE");
        assertThat(root.get("origin_audience_id").asText()).isEqualTo("audience-1");
        assertThat(root.get("lookalike_spec").get("country").asText()).isEqualTo("DE");
        assertThat(root.get("lookalike_spec").get("ratio").decimalValue()).isEqualByComparingTo("0.03");
        assertThat(audience.getAudienceType()).isEqualTo(MetaAudienceType.LOOKALIKE);
        assertThat(audience.getCountry()).isEqualTo("DE");
        assertThat(audience.getRatio()).isEqualByComparingTo("0.03");
        assertThat(audience.getStatus()).isEqualTo(MetaOperationStatus.SENT);
    }

    @Test
    void createsLookalikeAudienceWithPersistedDefaultRatio() {
        setupCommonMocks();
        when(graphApiClient.post(any(), any(), any())).thenReturn("{\"id\":\"lla-1\"}");
        when(graphApiClient.idFrom("{\"id\":\"lla-1\"}")).thenReturn("lla-1");

        MetaAudienceEntity audience = service.createLookalike(ACCOUNT_ID, "user-1",
                new MetaLookalikeAudienceCreateRequest("DE LLA", "audience-1", "DE", null));

        ArgumentCaptor<Map<String, Object>> payload = ArgumentCaptor.captor();
        verify(graphApiClient).post(eq("/act_123/customaudiences"), eq("access-token"), payload.capture());
        JsonNode root = objectMapper.valueToTree(payload.getValue());
        assertThat(root.get("lookalike_spec").get("ratio").decimalValue()).isEqualByComparingTo("0.01");
        assertThat(audience.getRatio()).isEqualByComparingTo("0.01");
    }

    @Test
    void createsLookalikeAudiencesForDistinctCountriesInBatch() {
        setupCommonMocks();
        when(graphApiClient.post(any(), any(), any()))
                .thenReturn("{\"id\":\"lla-de\"}", "{\"id\":\"lla-cz\"}");
        when(graphApiClient.idFrom("{\"id\":\"lla-de\"}")).thenReturn("lla-de");
        when(graphApiClient.idFrom("{\"id\":\"lla-cz\"}")).thenReturn("lla-cz");

        List<MetaAudienceEntity> audiences = service.createLookalikeBatch(ACCOUNT_ID, "user-1",
                new MetaLookalikeAudienceBatchCreateRequest(
                        "Expansion LLA",
                        "audience-1",
                        List.of("de", "DE", "cz"),
                        BigDecimal.valueOf(0.02)
                ));

        ArgumentCaptor<Map<String, Object>> payload = ArgumentCaptor.captor();
        verify(graphApiClient, times(2)).post(eq("/act_123/customaudiences"), eq("access-token"), payload.capture());
        assertThat(payload.getAllValues())
                .extracting(value -> objectMapper.valueToTree(value).get("lookalike_spec").get("country").asText())
                .containsExactly("DE", "CZ");
        assertThat(payload.getAllValues())
                .extracting(value -> objectMapper.valueToTree(value).get("name").asText())
                .containsExactly("Expansion LLA DE", "Expansion LLA CZ");
        assertThat(audiences)
                .extracting(MetaAudienceEntity::getMetaAudienceId)
                .containsExactly("lla-de", "lla-cz");
        verify(accountService).getForRemoteCall(ACCOUNT_ID, "user-1");
    }

    @Test
    void rejectsInvalidLookalikeCountryAndRatioBeforeCallingMeta() {
        setupCommonMocks();

        assertThatThrownBy(() -> service.createLookalike(ACCOUNT_ID, "user-1",
                new MetaLookalikeAudienceCreateRequest("Bad", "audience-1", "Germany", BigDecimal.valueOf(0.03))))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("country must be an ISO 3166-1 alpha-2 code");

        assertThatThrownBy(() -> service.createLookalike(ACCOUNT_ID, "user-1",
                new MetaLookalikeAudienceCreateRequest("Bad", "audience-1", "DE", BigDecimal.valueOf(0.30))))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("ratio must be greater than 0 and no more than 0.20");
    }

    @Test
    void rejectsInvalidLookalikeBatchBeforeCallingMeta() {
        assertThatThrownBy(() -> service.createLookalikeBatch(ACCOUNT_ID, "user-1",
                new MetaLookalikeAudienceBatchCreateRequest("Expansion", "audience-1", List.of(), BigDecimal.valueOf(0.02))))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("countries are required");

        assertThatThrownBy(() -> service.createLookalikeBatch(ACCOUNT_ID, "user-1",
                new MetaLookalikeAudienceBatchCreateRequest("Expansion", "audience-1", List.of("Germany"), BigDecimal.valueOf(0.02))))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("country must be an ISO 3166-1 alpha-2 code");

        verify(accountService, never()).getForRemoteCall(any(), any());
        verify(graphApiClient, never()).post(any(), any(), any());
    }

    @Test
    void uploadsAudienceUsersWithSchemaAndSha256HashedRows() {
        setupCommonMocks();
        when(uploadRepository.save(any(MetaAudienceUserUploadEntity.class))).thenAnswer(invocation -> invocation.getArgument(0));
        when(graphApiClient.post(any(), any(), any())).thenReturn("{\"num_received\":1}");

        MetaAudienceUserUploadEntity upload = service.uploadUsers(ACCOUNT_ID, "user-1", "audience-1",
                new MetaAudienceUserUploadRequest(
                        List.of(" email ", "phone"),
                        List.of(List.of("TEST@EXAMPLE.COM", "+48 500-100-200"))
                ));

        ArgumentCaptor<Map<String, Object>> payload = ArgumentCaptor.captor();
        verify(graphApiClient).post(eq("/audience-1/users"), eq("access-token"), payload.capture());
        JsonNode root = objectMapper.valueToTree(payload.getValue());
        assertThat(root.get("payload").get("schema").get(0).asText()).isEqualTo("EMAIL");
        assertThat(root.get("payload").get("schema").get(1).asText()).isEqualTo("PHONE");
        assertThat(root.get("payload").get("data").get(0).get(0).asText()).hasSize(64);
        assertThat(root.get("payload").get("data").get(0).get(1).asText())
                .isEqualTo("f057a25862fd0b26ff78f5af704e5d535b11822bb22321839031683b9b450cb7");
        assertThat(upload.getUserCount()).isEqualTo(1);
        assertThat(upload.getSchemaFields()).isEqualTo("EMAIL,PHONE");
        assertThat(upload.getStatus()).isEqualTo(MetaOperationStatus.SENT);
    }

    @Test
    void updatesCustomAudienceThroughMetaAudienceEdge() {
        setupCommonMocks();
        MetaAudienceEntity existing = existingAudience();
        when(audienceRepository.findByOwnerUserIdAndMetaAccountIdAndMetaAudienceId("user-1", ACCOUNT_ID, "audience-1"))
                .thenReturn(Optional.of(existing));
        when(graphApiClient.post(any(), any(), any())).thenReturn("{\"success\":true}");

        MetaAudienceEntity result = service.update(ACCOUNT_ID, "user-1", "audience-1",
                new MetaAudienceUpdateRequest("VIP Buyers", "Updated audience", 120));

        ArgumentCaptor<Map<String, Object>> payload = ArgumentCaptor.captor();
        verify(graphApiClient).post(eq("/audience-1"), eq("access-token"), payload.capture());
        assertThat(payload.getValue())
                .containsEntry("name", "VIP Buyers")
                .containsEntry("description", "Updated audience")
                .containsEntry("retention_days", 120);
        assertThat(result.getName()).isEqualTo("VIP Buyers");
        assertThat(result.getDescription()).isEqualTo("Updated audience");
        assertThat(result.getRetentionDays()).isEqualTo(120);
        assertThat(result.getStatus()).isEqualTo(MetaOperationStatus.SENT);
    }

    @Test
    void rejectsEmptyAudienceUpdateBeforeCallingMeta() {
        setupCommonMocks();
        when(audienceRepository.findByOwnerUserIdAndMetaAccountIdAndMetaAudienceId("user-1", ACCOUNT_ID, "audience-1"))
                .thenReturn(Optional.of(existingAudience()));

        assertThatThrownBy(() -> service.update(ACCOUNT_ID, "user-1", "audience-1",
                new MetaAudienceUpdateRequest(null, null, null)))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("at least one update field is required");

        verify(graphApiClient, never()).post(any(), any(), any());
    }

    @Test
    void deletesAudienceThroughMetaAudienceEdgeAndMarksLocalRecordDeleted() {
        setupCommonMocks();
        MetaAudienceEntity existing = existingAudience();
        when(audienceRepository.findByOwnerUserIdAndMetaAccountIdAndMetaAudienceId("user-1", ACCOUNT_ID, "audience-1"))
                .thenReturn(Optional.of(existing));
        when(graphApiClient.delete("/audience-1", "access-token")).thenReturn("{\"success\":true}");

        MetaAudienceEntity result = service.delete(ACCOUNT_ID, "user-1", "audience-1");

        verify(graphApiClient).delete("/audience-1", "access-token");
        assertThat(result.getStatus()).isEqualTo(MetaOperationStatus.DELETED);
        assertThat(result.getDeletedAt()).isNotNull();
    }

    @Test
    void syncsAudienceLifecycleStatusFromMeta() {
        setupCommonMocks();
        MetaAudienceEntity existing = existingAudience();
        when(audienceRepository.findByOwnerUserIdAndMetaAccountIdAndMetaAudienceId("user-1", ACCOUNT_ID, "audience-1"))
                .thenReturn(Optional.of(existing));
        when(graphApiClient.get(eq("/audience-1"), eq("access-token"), any()))
                .thenReturn("{\"id\":\"audience-1\",\"name\":\"VIP Buyers\",\"subtype\":\"CUSTOM\",\"operation_status\":{\"code\":200,\"description\":\"Normal\"},\"delivery_status\":{\"code\":300,\"description\":\"Ready\"},\"approximate_count\":42}");

        MetaAudienceEntity result = service.sync(ACCOUNT_ID, "user-1", "audience-1");

        ArgumentCaptor<Map<String, Object>> query = ArgumentCaptor.captor();
        verify(graphApiClient).get(eq("/audience-1"), eq("access-token"), query.capture());
        assertThat(query.getValue()).containsEntry("fields", "id,name,subtype,operation_status,delivery_status,approximate_count");
        assertThat(result.getName()).isEqualTo("VIP Buyers");
        assertThat(result.getOperationStatus()).contains("Normal");
        assertThat(result.getDeliveryStatus()).contains("Ready");
        assertThat(result.getApproximateCount()).isEqualTo(42);
        assertThat(result.getLastSyncedAt()).isNotNull();
    }

    @Test
    void rejectsUnsupportedSubtypeForCustomerFileCustomAudience() {
        setupCommonMocks();

        assertThatThrownBy(() -> service.createCustom(ACCOUNT_ID, "user-1",
                new MetaCustomAudienceCreateRequest("Website", null, "WEBSITE", 180, null)))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("subtype must be CUSTOM");
    }

    @Test
    void rejectsAudienceUploadRowsThatDoNotMatchSchemaWidth() {
        setupCommonMocks();

        assertThatThrownBy(() -> service.uploadUsers(ACCOUNT_ID, "user-1", "audience-1",
                new MetaAudienceUserUploadRequest(
                        List.of("EMAIL", "PHONE"),
                        List.of(List.of("TEST@EXAMPLE.COM"))
                )))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("data row size must match schema size");
    }

    @Test
    void rejectsUnsupportedAudienceSchemaFieldBeforeCallingMeta() {
        setupCommonMocks();

        assertThatThrownBy(() -> service.uploadUsers(ACCOUNT_ID, "user-1", "audience-1",
                new MetaAudienceUserUploadRequest(
                        List.of("EMIAL"),
                        List.of(List.of("test@example.com"))
                )))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("Unsupported Meta audience schema field");

        verify(graphApiClient, never()).post(any(), any(), any());
    }

    private void setupCommonMocks() {
        when(accountService.getForRemoteCall(ACCOUNT_ID, "user-1")).thenReturn(account());
        when(encryptionService.decrypt("encrypted-token")).thenReturn("access-token");
        when(audienceRepository.save(any(MetaAudienceEntity.class))).thenAnswer(invocation -> invocation.getArgument(0));
    }

    private static MetaAccountEntity account() {
        return MetaAccountEntity.create(MetaAccountEntity.MetaAccountCreation.builder()
                .ownerUserId("user-1")
                .name("Sandbox")
                .metaAccountId("act_123")
                .encryptedAccessToken("encrypted-token")
                .build());
    }

    private static MetaAudienceEntity existingAudience() {
        MetaAudienceEntity audience = MetaAudienceEntity.pending(
                "user-1",
                ACCOUNT_ID,
                "Buyers",
                "Recent buyers",
                MetaAudienceType.CUSTOM,
                "CUSTOM",
                null,
                null,
                null,
                180,
                "{}"
        );
        audience.sent("audience-1", "{\"id\":\"audience-1\"}");
        return audience;
    }
}
