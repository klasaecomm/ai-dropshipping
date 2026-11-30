package dev.aidropshipping.metaadsexchange.meta.application;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAccountEntity;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaInstantExperienceEntity;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaInstantExperienceRepository;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaOperationStatus;
import dev.aidropshipping.metaadsexchange.web.dto.MetaInstantExperienceCreateRequest;
import dev.aidropshipping.metaadsexchange.web.dto.MetaInstantExperienceElementRequest;

import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class MetaInstantExperienceServiceTests {

    private static final UUID ACCOUNT_ID = UUID.fromString("27412a67-648b-4aaa-b12d-53d5a195810d");

    private final MetaAccountService accountService = mock(MetaAccountService.class);
    private final MetaTokenEncryptionService encryptionService = mock(MetaTokenEncryptionService.class);
    private final MetaInstantExperienceRepository repository = mock(MetaInstantExperienceRepository.class);
    private final MetaGraphApiClient graphApiClient = mock(MetaGraphApiClient.class);
    private final ObjectMapper objectMapper = new ObjectMapper().findAndRegisterModules();
    private final MetaInstantExperienceService service = new MetaInstantExperienceService(
            accountService,
            encryptionService,
            repository,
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
    }

    @Test
    void createsCanvasElementsAndCanvasOnConfiguredPage() {
        setupCommonMocks();
        when(graphApiClient.post(eq("/page-1/canvas_elements"), eq("access-token"), any()))
                .thenReturn("{\"id\":\"element-1\"}")
                .thenReturn("{\"id\":\"element-2\"}");
        when(graphApiClient.idFrom("{\"id\":\"element-1\"}")).thenReturn("element-1");
        when(graphApiClient.idFrom("{\"id\":\"element-2\"}")).thenReturn("element-2");
        when(graphApiClient.post(eq("/page-1/canvases"), eq("access-token"), any()))
                .thenReturn("{\"id\":\"canvas-1\"}");
        when(graphApiClient.idFrom("{\"id\":\"canvas-1\"}")).thenReturn("canvas-1");

        MetaInstantExperienceEntity experience = service.create(ACCOUNT_ID, "user-1", request(null));

        ArgumentCaptor<Map<String, Object>> elementPayload = ArgumentCaptor.captor();
        verify(graphApiClient, org.mockito.Mockito.times(2))
                .post(eq("/page-1/canvas_elements"), eq("access-token"), elementPayload.capture());
        JsonNode firstElement = objectMapper.valueToTree(elementPayload.getAllValues().getFirst());
        assertThat(firstElement.get("canvas_text").get("text").asText()).isEqualTo("Hello");
        JsonNode secondElement = objectMapper.valueToTree(elementPayload.getAllValues().get(1));
        assertThat(secondElement.get("canvas_photo").get("photo_id").asText()).isEqualTo("photo-1");

        ArgumentCaptor<Map<String, Object>> canvasPayload = ArgumentCaptor.captor();
        verify(graphApiClient).post(eq("/page-1/canvases"), eq("access-token"), canvasPayload.capture());
        JsonNode canvas = objectMapper.valueToTree(canvasPayload.getValue());
        assertThat(canvas.get("name").asText()).isEqualTo("Collection IE");
        assertThat(canvas.get("body_element_ids").get(0).asText()).isEqualTo("element-1");
        assertThat(canvas.get("body_element_ids").get(1).asText()).isEqualTo("element-2");
        assertThat(canvas.get("is_published").asBoolean()).isFalse();
        assertThat(experience.getMetaCanvasId()).isEqualTo("canvas-1");
        assertThat(experience.getElementIdsJson()).contains("element-1", "element-2");
        assertThat(experience.getStatus()).isEqualTo(MetaOperationStatus.SENT);
    }

    @Test
    void requestPageIdOverridesAccountPageId() {
        setupCommonMocks();
        when(graphApiClient.post(eq("/request-page/canvas_elements"), eq("access-token"), any()))
                .thenReturn("{\"id\":\"element-1\"}");
        when(graphApiClient.idFrom("{\"id\":\"element-1\"}")).thenReturn("element-1");
        when(graphApiClient.post(eq("/request-page/canvases"), eq("access-token"), any()))
                .thenReturn("{\"id\":\"canvas-1\"}");
        when(graphApiClient.idFrom("{\"id\":\"canvas-1\"}")).thenReturn("canvas-1");

        MetaInstantExperienceEntity experience = service.create(ACCOUNT_ID, "user-1", request("request-page"));

        assertThat(experience.getPageId()).isEqualTo("request-page");
        verify(graphApiClient, org.mockito.Mockito.times(2)).post(eq("/request-page/canvas_elements"), eq("access-token"), any());
        verify(graphApiClient).post(eq("/request-page/canvases"), eq("access-token"), any());
    }

    @Test
    void rejectsUnsupportedElementAndMalformedPayloadBeforeCallingMeta() {
        setupCommonMocks();

        assertThatThrownBy(() -> service.create(ACCOUNT_ID, "user-1", new MetaInstantExperienceCreateRequest(
                "Bad",
                null,
                null,
                false,
                false,
                false,
                List.of(new MetaInstantExperienceElementRequest("UNKNOWN", "{}"))
        )))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("Unsupported Instant Experience elementType");

        assertThatThrownBy(() -> service.create(ACCOUNT_ID, "user-1", new MetaInstantExperienceCreateRequest(
                "Bad",
                null,
                null,
                false,
                false,
                false,
                List.of(new MetaInstantExperienceElementRequest("TEXT", "[]"))
        )))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("payloadJson must be a JSON object");

        verify(graphApiClient, never()).post(any(), any(), any());
    }

    private void setupCommonMocks() {
        when(accountService.getForRemoteCall(ACCOUNT_ID, "user-1")).thenReturn(account());
        when(accountService.get(ACCOUNT_ID, "user-1")).thenReturn(account());
        when(encryptionService.decrypt("encrypted-token")).thenReturn("access-token");
        when(repository.save(any(MetaInstantExperienceEntity.class))).thenAnswer(invocation -> invocation.getArgument(0));
    }

    private static MetaInstantExperienceCreateRequest request(String pageId) {
        return new MetaInstantExperienceCreateRequest(
                "Collection IE",
                pageId,
                "#FFFFFF",
                false,
                false,
                true,
                List.of(
                        new MetaInstantExperienceElementRequest("TEXT", "{\"text\":\"Hello\"}"),
                        new MetaInstantExperienceElementRequest("PHOTO", "{\"photo_id\":\"photo-1\"}")
                )
        );
    }

    private static MetaAccountEntity account() {
        return MetaAccountEntity.create(MetaAccountEntity.MetaAccountCreation.builder()
                .ownerUserId("user-1")
                .name("Sandbox")
                .metaAccountId("act_123")
                .pageId("page-1")
                .encryptedAccessToken("encrypted-token")
                .build());
    }
}
