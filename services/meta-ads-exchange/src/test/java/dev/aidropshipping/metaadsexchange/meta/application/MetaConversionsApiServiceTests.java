package dev.aidropshipping.metaadsexchange.meta.application;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAccountEntity;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaConversionEventSourceChannel;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaConversionEventSourceType;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaConversionsEventEntity;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaConversionsEventRepository;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaOperationStatus;
import dev.aidropshipping.metaadsexchange.web.dto.MetaConversionBatchRequest;
import dev.aidropshipping.metaadsexchange.web.dto.MetaConversionDeduplicationReportResponse;
import dev.aidropshipping.metaadsexchange.web.dto.MetaConversionEventRequest;

import java.math.BigDecimal;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class MetaConversionsApiServiceTests {

    private static final UUID ACCOUNT_ID = UUID.fromString("27412a67-648b-4aaa-b12d-53d5a195810d");

    private final MetaAccountService accountService = mock(MetaAccountService.class);
    private final MetaTokenEncryptionService encryptionService = mock(MetaTokenEncryptionService.class);
    private final MetaConversionsEventRepository repository = mock(MetaConversionsEventRepository.class);
    private final MetaGraphApiClient graphApiClient = mock(MetaGraphApiClient.class);
    private final ObjectMapper objectMapper = new ObjectMapper().findAndRegisterModules();
    private final Clock clock = Clock.fixed(Instant.ofEpochSecond(1_750_000_100L), ZoneOffset.UTC);
    private final MetaConversionsApiService service = new MetaConversionsApiService(
            accountService,
            encryptionService,
            repository,
            graphApiClient,
            objectMapper,
            clock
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
    void rejectsMissingRequestBeforeResolvingAccountOrSavingAudit() {
        org.assertj.core.api.Assertions.assertThatThrownBy(() -> service.send(ACCOUNT_ID, "user-1", null))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("request is required");

        verify(accountService, never()).getForRemoteCall(any(), any());
        verify(repository, never()).save(any());
        verify(graphApiClient, never()).post(any(), any(), any());
    }

    @Test
    void sendsConversionsApiEventToPixelEventsEndpointWithHashedUserData() throws Exception {
        when(accountService.getForRemoteCall(ACCOUNT_ID, "user-1")).thenReturn(account());
        when(encryptionService.decrypt("encrypted-token")).thenReturn("access-token");
        when(repository.findFirstByOwnerUserIdAndMetaAccountIdAndPixelIdAndEventSourceTypeAndEventNameAndEventIdAndStatusOrderByCreatedAtDesc(
                "user-1", ACCOUNT_ID, "pixel-1", MetaConversionEventSourceType.PIXEL, "Purchase", "order-1", MetaOperationStatus.SENT
        )).thenReturn(Optional.empty());
        when(repository.save(any(MetaConversionsEventEntity.class))).thenAnswer(invocation -> invocation.getArgument(0));
        when(graphApiClient.post(any(), any(), any())).thenReturn("{\"events_received\":1}");

        MetaConversionsEventEntity event = service.send(ACCOUNT_ID, "user-1", new MetaConversionEventRequest(
                null,
                "Purchase",
                1_750_000_000L,
                "order-1",
                "website",
                "https://shop.example/order",
                "TEST@EXAMPLE.COM",
                "+48 500-100-200",
                "customer-1",
                "127.0.0.1",
                "JUnit",
                BigDecimal.valueOf(123.45),
                "PLN",
                "order-1",
                "TEST123",
                Map.of("content_name", "Product")
        ));

        ArgumentCaptor<Map<String, Object>> payload = ArgumentCaptor.captor();
        verify(graphApiClient).post(eq("/pixel-1/events"), eq("access-token"), payload.capture());
        JsonNode root = objectMapper.valueToTree(payload.getValue());
        JsonNode sentEvent = root.get("data").get(0);
        assertThat(sentEvent.get("event_name").asText()).isEqualTo("Purchase");
        assertThat(sentEvent.get("event_time").asLong()).isEqualTo(1_750_000_000L);
        assertThat(sentEvent.get("user_data").get("em").asText()).hasSize(64);
        assertThat(sentEvent.get("user_data").get("em").asText()).isLowerCase();
        assertThat(sentEvent.get("user_data").get("ph").asText())
                .isEqualTo("f057a25862fd0b26ff78f5af704e5d535b11822bb22321839031683b9b450cb7");
        assertThat(sentEvent.get("custom_data").get("currency").asText()).isEqualTo("PLN");
        assertThat(root.get("test_event_code").asText()).isEqualTo("TEST123");
        assertThat(event.getStatus()).isEqualTo(MetaOperationStatus.SENT);
    }

    @Test
    void sendsFbpAndFbcUnhashedInUserData() throws Exception {
        when(accountService.getForRemoteCall(ACCOUNT_ID, "user-1")).thenReturn(account());
        when(encryptionService.decrypt("encrypted-token")).thenReturn("access-token");
        when(repository.findFirstByOwnerUserIdAndMetaAccountIdAndPixelIdAndEventSourceTypeAndEventNameAndEventIdAndStatusOrderByCreatedAtDesc(
                "user-1", ACCOUNT_ID, "pixel-1", MetaConversionEventSourceType.PIXEL, "Purchase", "order-2", MetaOperationStatus.SENT
        )).thenReturn(Optional.empty());
        when(repository.save(any(MetaConversionsEventEntity.class))).thenAnswer(invocation -> invocation.getArgument(0));
        when(graphApiClient.post(any(), any(), any())).thenReturn("{\"events_received\":1}");

        service.send(ACCOUNT_ID, "user-1", new MetaConversionEventRequest(
                null, "Purchase", 1_750_000_000L, "order-2", "website", "https://shop.example/order",
                null, null, null, "127.0.0.1", "JUnit", BigDecimal.ONE, "PLN", "order-2", null, Map.of(),
                null, null, null, null, null,
                "fb.1.1750000000000.1234567890", "fb.1.1750000000000.IwAR2_ab-C"
        ));

        ArgumentCaptor<Map<String, Object>> payload = ArgumentCaptor.captor();
        verify(graphApiClient).post(eq("/pixel-1/events"), eq("access-token"), payload.capture());
        JsonNode userData = objectMapper.valueToTree(payload.getValue()).get("data").get(0).get("user_data");
        assertThat(userData.get("fbp").asText()).isEqualTo("fb.1.1750000000000.1234567890");
        assertThat(userData.get("fbc").asText()).isEqualTo("fb.1.1750000000000.IwAR2_ab-C");
        assertThat(sentEventCustomData(payload.getValue()).has("fbp")).isFalse();
    }

    @Test
    void readsFbpAndFbcFromPanelJson() throws Exception {
        // The panel sends them as top-level event fields next to clientIpAddress.
        MetaConversionEventRequest request = objectMapper.readValue("""
                {"eventName":"Purchase","eventTime":1750000000,"eventId":"zakup-1","clientIpAddress":"127.0.0.1",
                 "fbp":"fb.1.1750000000000.1234567890","fbc":"fb.1.1750000000000.IwAR2_ab-C"}
                """, MetaConversionEventRequest.class);
        assertThat(request.fbp()).isEqualTo("fb.1.1750000000000.1234567890");
        assertThat(request.fbc()).isEqualTo("fb.1.1750000000000.IwAR2_ab-C");
        assertThat(request.clientIpAddress()).isEqualTo("127.0.0.1");
    }

    private JsonNode sentEventCustomData(Map<String, Object> payload) {
        return objectMapper.valueToTree(payload).get("data").get(0).get("custom_data");
    }

    @Test
    void sendsOfflineConversionsApiEventToDatasetEventsEndpoint() throws Exception {
        when(accountService.getForRemoteCall(ACCOUNT_ID, "user-1")).thenReturn(account());
        when(encryptionService.decrypt("encrypted-token")).thenReturn("access-token");
        when(repository.findFirstByOwnerUserIdAndMetaAccountIdAndPixelIdAndEventSourceTypeAndEventNameAndEventIdAndStatusOrderByCreatedAtDesc(
                "user-1", ACCOUNT_ID, "dataset-1", MetaConversionEventSourceType.OFFLINE_DATASET, "Purchase", "offline-order-1", MetaOperationStatus.SENT
        )).thenReturn(Optional.empty());
        when(repository.save(any(MetaConversionsEventEntity.class))).thenAnswer(invocation -> invocation.getArgument(0));
        when(graphApiClient.post(any(), any(), any())).thenReturn("{\"events_received\":1}");

        MetaConversionsEventEntity event = service.sendOffline(ACCOUNT_ID, "user-1", new MetaConversionEventRequest(
                null,
                "Purchase",
                1_750_000_000L,
                "offline-order-1",
                null,
                null,
                "TEST@EXAMPLE.COM",
                null,
                "customer-1",
                null,
                null,
                BigDecimal.valueOf(99),
                "PLN",
                "offline-order-1",
                null,
                Map.of("store_id", "warsaw-1"),
                null,
                null,
                null,
                "dataset-1",
                null
        ));

        ArgumentCaptor<Map<String, Object>> payload = ArgumentCaptor.captor();
        verify(graphApiClient).post(eq("/dataset-1/events"), eq("access-token"), payload.capture());
        JsonNode sentEvent = objectMapper.valueToTree(payload.getValue()).get("data").get(0);
        assertThat(sentEvent.get("action_source").asText()).isEqualTo("physical_store");
        assertThat(sentEvent.has("event_source_url")).isFalse();
        assertThat(event.getEventSourceType()).isEqualTo(MetaConversionEventSourceType.OFFLINE_DATASET);
        assertThat(event.getEventSourceChannel().name()).isEqualTo("OFFLINE");
        assertThat(event.getPixelId()).isEqualTo("dataset-1");
    }

    @Test
    void normalizesConversionsApiActionSourceBeforeSending() {
        when(accountService.getForRemoteCall(ACCOUNT_ID, "user-1")).thenReturn(account());
        when(encryptionService.decrypt("encrypted-token")).thenReturn("access-token");
        when(repository.findFirstByOwnerUserIdAndMetaAccountIdAndPixelIdAndEventNameAndEventIdAndStatusOrderByCreatedAtDesc(
                "user-1", ACCOUNT_ID, "pixel-1", "Purchase", "order-2", MetaOperationStatus.SENT
        )).thenReturn(Optional.empty());
        when(repository.save(any(MetaConversionsEventEntity.class))).thenAnswer(invocation -> invocation.getArgument(0));
        when(graphApiClient.post(any(), any(), any())).thenReturn("{\"events_received\":1}");

        service.send(ACCOUNT_ID, "user-1", new MetaConversionEventRequest(
                null,
                "Purchase",
                1_750_000_000L,
                "order-2",
                " Website ",
                "https://shop.example/order",
                "test@example.com",
                null,
                null,
                null,
                null,
                BigDecimal.valueOf(123.45),
                "PLN",
                "order-2",
                null,
                Map.of()
        ));

        ArgumentCaptor<Map<String, Object>> payload = ArgumentCaptor.captor();
        verify(graphApiClient).post(eq("/pixel-1/events"), eq("access-token"), payload.capture());
        JsonNode sentEvent = objectMapper.valueToTree(payload.getValue()).get("data").get(0);
        assertThat(sentEvent.get("action_source").asText()).isEqualTo("website");
    }

    @Test
    void sendsLimitedDataUseProcessingOptionsWhenProvided() {
        when(accountService.getForRemoteCall(ACCOUNT_ID, "user-1")).thenReturn(account());
        when(encryptionService.decrypt("encrypted-token")).thenReturn("access-token");
        when(repository.findFirstByOwnerUserIdAndMetaAccountIdAndPixelIdAndEventNameAndEventIdAndStatusOrderByCreatedAtDesc(
                "user-1", ACCOUNT_ID, "pixel-1", "Purchase", "order-ldu", MetaOperationStatus.SENT
        )).thenReturn(Optional.empty());
        when(repository.save(any(MetaConversionsEventEntity.class))).thenAnswer(invocation -> invocation.getArgument(0));
        when(graphApiClient.post(any(), any(), any())).thenReturn("{\"events_received\":1}");

        service.send(ACCOUNT_ID, "user-1", new MetaConversionEventRequest(
                null,
                "Purchase",
                1_750_000_000L,
                "order-ldu",
                "website",
                "https://shop.example/order",
                "test@example.com",
                null,
                null,
                "127.0.0.1",
                "JUnit",
                BigDecimal.valueOf(123.45),
                "PLN",
                "order-ldu",
                null,
                Map.of(),
                List.of("ldu"),
                1,
                1000
        ));

        ArgumentCaptor<Map<String, Object>> payload = ArgumentCaptor.captor();
        verify(graphApiClient).post(eq("/pixel-1/events"), eq("access-token"), payload.capture());
        JsonNode sentEvent = objectMapper.valueToTree(payload.getValue()).get("data").get(0);
        assertThat(sentEvent.get("data_processing_options").get(0).asText()).isEqualTo("LDU");
        assertThat(sentEvent.get("data_processing_options_country").asInt()).isEqualTo(1);
        assertThat(sentEvent.get("data_processing_options_state").asInt()).isEqualTo(1000);
    }

    @Test
    void rejectsInvalidConversionsApiActionSourceBeforeSavingOrCallingMeta() {
        when(accountService.getForRemoteCall(ACCOUNT_ID, "user-1")).thenReturn(account());

        org.assertj.core.api.Assertions.assertThatThrownBy(() -> service.send(ACCOUNT_ID, "user-1",
                new MetaConversionEventRequest(
                        null,
                        "Purchase",
                        1_750_000_000L,
                        "order-3",
                        "landing_page",
                        "https://shop.example/order",
                        "test@example.com",
                        null,
                        null,
                        null,
                        null,
                        BigDecimal.valueOf(123.45),
                        "PLN",
                        "order-3",
                        null,
                        Map.of()
                )))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("actionSource must be one of");

        verify(repository, never()).save(any());
        verify(graphApiClient, never()).post(any(), any(), any());
    }

    @Test
    void rejectsWebsiteEventWithoutEventSourceUrlBeforeSavingOrCallingMeta() {
        when(accountService.getForRemoteCall(ACCOUNT_ID, "user-1")).thenReturn(account());

        org.assertj.core.api.Assertions.assertThatThrownBy(() -> service.send(ACCOUNT_ID, "user-1",
                new MetaConversionEventRequest(
                        null,
                        "Purchase",
                        1_750_000_000L,
                        "order-website-url-required",
                        "website",
                        null,
                        "test@example.com",
                        null,
                        null,
                        null,
                        null,
                        BigDecimal.valueOf(123.45),
                        "PLN",
                        "order-website-url-required",
                        null,
                        Map.of()
                )))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("eventSourceUrl is required");

        verify(repository, never()).save(any());
        verify(graphApiClient, never()).post(any(), any(), any());
    }

    @Test
    void rejectsLimitedDataUseWithoutCountryAndStateBeforeSavingOrCallingMeta() {
        when(accountService.getForRemoteCall(ACCOUNT_ID, "user-1")).thenReturn(account());

        org.assertj.core.api.Assertions.assertThatThrownBy(() -> service.send(ACCOUNT_ID, "user-1",
                new MetaConversionEventRequest(
                        null,
                        "Purchase",
                        1_750_000_000L,
                        "order-ldu-invalid",
                        "website",
                        "https://shop.example/order",
                        "test@example.com",
                        null,
                        null,
                        "127.0.0.1",
                        "JUnit",
                        BigDecimal.valueOf(123.45),
                        "PLN",
                        "order-ldu-invalid",
                        null,
                        Map.of(),
                        List.of("LDU"),
                        null,
                        null
                )))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("dataProcessingOptionsCountry is required");

        verify(repository, never()).save(any());
        verify(graphApiClient, never()).post(any(), any(), any());
    }

    @Test
    void rejectsInvalidLimitedDataUseCountryOrStateBeforeSavingOrCallingMeta() {
        when(accountService.getForRemoteCall(ACCOUNT_ID, "user-1")).thenReturn(account());

        org.assertj.core.api.Assertions.assertThatThrownBy(() -> service.send(ACCOUNT_ID, "user-1",
                new MetaConversionEventRequest(
                        null,
                        "Purchase",
                        1_750_000_000L,
                        "order-ldu-invalid-values",
                        "website",
                        "https://shop.example/order",
                        "test@example.com",
                        null,
                        null,
                        "127.0.0.1",
                        "JUnit",
                        BigDecimal.valueOf(123.45),
                        "PLN",
                        "order-ldu-invalid-values",
                        null,
                        Map.of(),
                        List.of("LDU"),
                        2,
                        1000
                )))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("dataProcessingOptionsCountry must be 0 or 1");

        verify(repository, never()).save(any());
        verify(graphApiClient, never()).post(any(), any(), any());
    }

    @Test
    void rejectsMissingEventTimeBeforeSavingOrCallingMeta() {
        when(accountService.getForRemoteCall(ACCOUNT_ID, "user-1")).thenReturn(account());

        org.assertj.core.api.Assertions.assertThatThrownBy(() -> service.send(ACCOUNT_ID, "user-1",
                new MetaConversionEventRequest(
                        null,
                        "Purchase",
                        null,
                        "order-event-time-required",
                        "website",
                        "https://shop.example/order",
                        "test@example.com",
                        null,
                        null,
                        null,
                        null,
                        BigDecimal.valueOf(123.45),
                        "PLN",
                        "order-event-time-required",
                        null,
                        Map.of()
                )))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("eventTime is required");

        verify(repository, never()).save(any());
        verify(graphApiClient, never()).post(any(), any(), any());
    }

    @Test
    void rejectsEventTimeOlderThanSevenDaysBeforeSavingOrCallingMeta() {
        when(accountService.getForRemoteCall(ACCOUNT_ID, "user-1")).thenReturn(account());

        org.assertj.core.api.Assertions.assertThatThrownBy(() -> service.send(ACCOUNT_ID, "user-1",
                new MetaConversionEventRequest(
                        null,
                        "Purchase",
                        1_750_000_100L - 8 * 24 * 60 * 60,
                        "order-old-event-time",
                        "website",
                        "https://shop.example/order",
                        "test@example.com",
                        null,
                        null,
                        null,
                        null,
                        BigDecimal.valueOf(123.45),
                        "PLN",
                        "order-old-event-time",
                        null,
                        Map.of()
                )))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("eventTime cannot be older than 7 days");

        verify(repository, never()).save(any());
        verify(graphApiClient, never()).post(any(), any(), any());
    }

    @Test
    void rejectsEventWithoutUserDataBeforeSavingOrCallingMeta() {
        when(accountService.getForRemoteCall(ACCOUNT_ID, "user-1")).thenReturn(account());

        org.assertj.core.api.Assertions.assertThatThrownBy(() -> service.send(ACCOUNT_ID, "user-1",
                new MetaConversionEventRequest(
                        null,
                        "Purchase",
                        1_750_000_000L,
                        "order-user-data-required",
                        "website",
                        "https://shop.example/order",
                        null,
                        null,
                        null,
                        null,
                        null,
                        BigDecimal.valueOf(123.45),
                        "PLN",
                        "order-user-data-required",
                        null,
                        Map.of()
                )))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("userData is required");

        verify(repository, never()).save(any());
        verify(graphApiClient, never()).post(any(), any(), any());
    }

    @Test
    void returnsAlreadySentEventForSameEventIdWithoutCallingMetaAgain() {
        MetaConversionsEventEntity alreadySent = MetaConversionsEventEntity.pending(
                "user-1",
                ACCOUNT_ID,
                "pixel-1",
                "Purchase",
                "order-1",
                "{}"
        );
        alreadySent.sent("{\"events_received\":1}");
        when(accountService.getForRemoteCall(ACCOUNT_ID, "user-1")).thenReturn(account());
        when(repository.findFirstByOwnerUserIdAndMetaAccountIdAndPixelIdAndEventSourceTypeAndEventNameAndEventIdAndStatusOrderByCreatedAtDesc(
                "user-1", ACCOUNT_ID, "pixel-1", MetaConversionEventSourceType.PIXEL, "Purchase", "order-1", MetaOperationStatus.SENT
        )).thenReturn(Optional.of(alreadySent));

        MetaConversionsEventEntity event = service.send(ACCOUNT_ID, "user-1", new MetaConversionEventRequest(
                null,
                "Purchase",
                1_750_000_000L,
                " order-1 ",
                "website",
                "https://shop.example/order",
                "test@example.com",
                null,
                null,
                null,
                null,
                BigDecimal.valueOf(123.45),
                "PLN",
                "order-1",
                null,
                Map.of()
        ));

        assertThat(event).isSameAs(alreadySent);
        verify(graphApiClient, never()).post(any(), any(), any());
        verify(repository, never()).save(any());
    }

    @Test
    void sendsConversionsApiEventsInOneBatchRequest() {
        when(accountService.getForRemoteCall(ACCOUNT_ID, "user-1")).thenReturn(account());
        when(encryptionService.decrypt("encrypted-token")).thenReturn("access-token");
        when(repository.findFirstByOwnerUserIdAndMetaAccountIdAndPixelIdAndEventNameAndEventIdAndStatusOrderByCreatedAtDesc(
                eq("user-1"), eq(ACCOUNT_ID), eq("pixel-1"), eq("Purchase"), any(), eq(MetaOperationStatus.SENT)
        )).thenReturn(Optional.empty());
        when(repository.save(any(MetaConversionsEventEntity.class))).thenAnswer(invocation -> invocation.getArgument(0));
        when(graphApiClient.post(any(), any(), any())).thenReturn("{\"events_received\":2}");

        List<MetaConversionsEventEntity> events = service.sendBatch(ACCOUNT_ID, "user-1", new MetaConversionBatchRequest(
                null,
                "TEST123",
                List.of(
                        conversion("order-batch-1"),
                        conversion("order-batch-2")
                )
        ));

        ArgumentCaptor<Map<String, Object>> payload = ArgumentCaptor.captor();
        verify(graphApiClient).post(eq("/pixel-1/events"), eq("access-token"), payload.capture());
        JsonNode root = objectMapper.valueToTree(payload.getValue());
        assertThat(root.get("data")).hasSize(2);
        assertThat(root.get("test_event_code").asText()).isEqualTo("TEST123");
        assertThat(events).hasSize(2);
        assertThat(events).allMatch(event -> event.getStatus() == MetaOperationStatus.SENT);
    }

    @Test
    void schedulesRetryWhenConversionsApiSendFails() {
        when(accountService.getForRemoteCall(ACCOUNT_ID, "user-1")).thenReturn(account());
        when(encryptionService.decrypt("encrypted-token")).thenReturn("access-token");
        when(repository.findFirstByOwnerUserIdAndMetaAccountIdAndPixelIdAndEventNameAndEventIdAndStatusOrderByCreatedAtDesc(
                "user-1", ACCOUNT_ID, "pixel-1", "Purchase", "order-failed", MetaOperationStatus.SENT
        )).thenReturn(Optional.empty());
        when(repository.save(any(MetaConversionsEventEntity.class))).thenAnswer(invocation -> invocation.getArgument(0));
        when(graphApiClient.post(any(), any(), any())).thenThrow(new IllegalStateException("temporary"));

        MetaConversionsEventEntity event = service.send(ACCOUNT_ID, "user-1", conversion("order-failed"));

        assertThat(event.getStatus()).isEqualTo(MetaOperationStatus.FAILED);
        assertThat(event.getNextRetryAt()).isNotNull();
        assertThat(event.getRetryMessage()).contains("Scheduled retry");
    }

    @Test
    void retriesDueConversionsApiEventsFromStoredPayload() {
        MetaConversionsEventEntity event = MetaConversionsEventEntity.pending(
                "user-1",
                ACCOUNT_ID,
                "pixel-1",
                "Purchase",
                "order-retry",
                "{\"data\":[{\"event_name\":\"Purchase\",\"event_time\":1750000000,\"action_source\":\"website\",\"event_source_url\":\"https://shop.example/order\",\"event_id\":\"order-retry\",\"user_data\":{\"em\":\"hash\"}}]}"
        );
        event.failed("temporary");
        event.scheduleRetry(clock.instant().minusSeconds(1), "retry now");
        when(repository.findDueRetries(any(Instant.class), eq(3), any())).thenReturn(List.of(event));
        when(accountService.getForRemoteCall(ACCOUNT_ID, "user-1")).thenReturn(account());
        when(encryptionService.decrypt("encrypted-token")).thenReturn("access-token");
        when(graphApiClient.post(any(), any(), any())).thenReturn("{\"events_received\":1}");

        int retried = service.retryDueEvents(3, 50);

        assertThat(retried).isEqualTo(1);
        assertThat(event.getRetryAttempts()).isEqualTo(1);
        assertThat(event.getStatus()).isEqualTo(MetaOperationStatus.SENT);
        verify(graphApiClient).post(eq("/pixel-1/events"), eq("access-token"), any());
        verify(repository).save(event);
    }

    @Test
    void reportsBrowserServerDeduplicationCoverage() {
        MetaConversionsEventEntity serverEvent = MetaConversionsEventEntity.pending(
                "user-1",
                ACCOUNT_ID,
                "pixel-1",
                MetaConversionEventSourceType.PIXEL,
                MetaConversionEventSourceChannel.SERVER,
                "Purchase",
                "dedup-1",
                "{}"
        );
        serverEvent.sent("{\"events_received\":1}");
        MetaConversionsEventEntity browserEvent = MetaConversionsEventEntity.pending(
                "user-1",
                ACCOUNT_ID,
                "pixel-1",
                MetaConversionEventSourceType.PIXEL,
                MetaConversionEventSourceChannel.BROWSER,
                "Purchase",
                "dedup-1",
                "{}"
        );
        browserEvent.sent("{\"events_received\":1}");
        Instant from = clock.instant().minusSeconds(60);
        Instant to = clock.instant();
        when(accountService.getForRemoteCall(ACCOUNT_ID, "user-1")).thenReturn(account());
        when(repository.findAllByOwnerUserIdAndMetaAccountIdAndCreatedAtBetweenAndEventIdIsNotNull(
                "user-1",
                ACCOUNT_ID,
                from,
                to
        )).thenReturn(List.of(serverEvent, browserEvent));

        MetaConversionDeduplicationReportResponse report = service.deduplicationReport(ACCOUNT_ID, "user-1", from, to);

        assertThat(report.eventsWithEventId()).isEqualTo(2);
        assertThat(report.uniqueEventIds()).isEqualTo(1);
        assertThat(report.duplicatedEventIds()).isEqualTo(1);
        assertThat(report.browserServerMatchedEventIds()).isEqualTo(1);
        assertThat(report.groups()).singleElement()
                .satisfies(group -> {
                    assertThat(group.eventId()).isEqualTo("dedup-1");
                    assertThat(group.channelCounts()).containsEntry("SERVER", 1L);
                    assertThat(group.channelCounts()).containsEntry("BROWSER", 1L);
                    assertThat(group.browserServerMatched()).isTrue();
                });
    }

    private static MetaConversionEventRequest conversion(String eventId) {
        return new MetaConversionEventRequest(
                null,
                "Purchase",
                1_750_000_000L,
                eventId,
                "website",
                "https://shop.example/order",
                "test@example.com",
                null,
                null,
                null,
                null,
                BigDecimal.valueOf(123.45),
                "PLN",
                eventId,
                null,
                Map.of()
        );
    }

    private static MetaAccountEntity account() {
        return MetaAccountEntity.create(MetaAccountEntity.MetaAccountCreation.builder()
                .ownerUserId("user-1")
                .name("Sandbox")
                .metaAccountId("act_123")
                .pixelId("pixel-1")
                .encryptedAccessToken("encrypted-token")
                .build());
    }
}
