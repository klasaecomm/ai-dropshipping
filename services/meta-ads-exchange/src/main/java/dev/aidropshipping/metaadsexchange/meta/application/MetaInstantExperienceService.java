package dev.aidropshipping.metaadsexchange.meta.application;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAccountEntity;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaInstantExperienceEntity;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaInstantExperienceRepository;
import dev.aidropshipping.metaadsexchange.web.dto.MetaInstantExperienceCreateRequest;
import dev.aidropshipping.metaadsexchange.web.dto.MetaInstantExperienceElementRequest;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;

@Service
@RequiredArgsConstructor
public class MetaInstantExperienceService {

    private static final Map<String, String> ELEMENT_PARAMS = Map.ofEntries(
            Map.entry("BUTTON", "canvas_button"),
            Map.entry("CAROUSEL", "canvas_carousel"),
            Map.entry("EXISTING_POST", "canvas_existing_post"),
            Map.entry("FOOTER", "canvas_footer"),
            Map.entry("HEADER", "canvas_header"),
            Map.entry("LEAD_FORM", "canvas_lead_form"),
            Map.entry("PHOTO", "canvas_photo"),
            Map.entry("PRODUCT_LIST", "canvas_product_list"),
            Map.entry("PRODUCT_SET", "canvas_product_set"),
            Map.entry("STORE_LOCATOR", "canvas_store_locator"),
            Map.entry("TEMPLATE_VIDEO", "canvas_template_video"),
            Map.entry("TEXT", "canvas_text"),
            Map.entry("VIDEO", "canvas_video")
    );

    private final MetaAccountService accountService;
    private final MetaTokenEncryptionService encryptionService;
    private final MetaInstantExperienceRepository repository;
    private final MetaGraphApiClient graphApiClient;
    private final ObjectMapper objectMapper;

    @Transactional(readOnly = true)
    public List<MetaInstantExperienceEntity> list(UUID accountId, String ownerUserId) {
        accountService.get(accountId, ownerUserId);
        return repository.findAllByOwnerUserIdAndMetaAccountIdOrderByCreatedAtDesc(ownerUserId, accountId);
    }

    @Transactional
    public MetaInstantExperienceEntity create(UUID accountId, String ownerUserId, MetaInstantExperienceCreateRequest request) {
        if (request == null) {
            throw new IllegalArgumentException("request is required");
        }
        MetaAccountEntity account = accountService.getForRemoteCall(accountId, ownerUserId);
        String pageId = firstText(request.pageId(), account.getPageId(), "pageId");
        String name = requireText(request.name(), "name");
        List<PreparedElement> elements = prepareElements(request.elements());
        Map<String, Object> auditPayload = new LinkedHashMap<>();
        auditPayload.put("name", name);
        auditPayload.put("page_id", pageId);
        auditPayload.put("elements", elements.stream().map(PreparedElement::audit).toList());
        putIfText(auditPayload, "background_color", request.backgroundColor());
        putIfNotNull(auditPayload, "is_published", request.published());
        putIfNotNull(auditPayload, "is_hidden", request.hidden());
        putIfNotNull(auditPayload, "enable_swipe_to_open", request.enableSwipeToOpen());

        MetaInstantExperienceEntity experience = repository.save(MetaInstantExperienceEntity.pending(
                MetaInstantExperienceEntity.MetaInstantExperienceCreation.builder()
                        .ownerUserId(ownerUserId)
                        .metaAccountId(accountId)
                        .pageId(pageId)
                        .name(name)
                        .backgroundColor(normalizedText(request.backgroundColor()))
                        .published(request.published())
                        .hidden(request.hidden())
                        .requestPayload(toJson(auditPayload))
                        .build()
        ));

        List<String> elementIds = new ArrayList<>();
        try {
            String token = encryptionService.decrypt(account.getEncryptedAccessToken());
            for (PreparedElement element : elements) {
                String elementResponse = graphApiClient.post(
                        account,
                        "instant-experience.element.create",
                        "/" + pageId + "/canvas_elements",
                        token,
                        element.payload()
                );
                String elementId = requireText(graphApiClient.idFrom(elementResponse), "canvasElementId");
                elementIds.add(elementId);
            }
            Map<String, Object> canvasPayload = canvasPayload(request, name, elementIds);
            String response = graphApiClient.post(
                    account,
                    "instant-experience.canvas.create",
                    "/" + pageId + "/canvases",
                    token,
                    canvasPayload
            );
            experience.sent(graphApiClient.idFrom(response), toJson(elementIds), response);
        } catch (RuntimeException exception) {
            experience.failed(exception.getMessage(), toJson(elementIds));
        }
        return repository.save(experience);
    }

    private Map<String, Object> canvasPayload(MetaInstantExperienceCreateRequest request, String name, List<String> elementIds) {
        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("name", name);
        payload.put("body_element_ids", elementIds);
        putIfText(payload, "background_color", request.backgroundColor());
        putIfNotNull(payload, "is_published", request.published());
        putIfNotNull(payload, "is_hidden", request.hidden());
        putIfNotNull(payload, "enable_swipe_to_open", request.enableSwipeToOpen());
        return payload;
    }

    private List<PreparedElement> prepareElements(List<MetaInstantExperienceElementRequest> elements) {
        if (elements == null || elements.isEmpty()) {
            throw new IllegalArgumentException("elements are required");
        }
        List<PreparedElement> prepared = new ArrayList<>();
        for (MetaInstantExperienceElementRequest element : elements) {
            if (element == null) {
                throw new IllegalArgumentException("element is required");
            }
            String type = requireText(element.elementType(), "elementType").toUpperCase(Locale.ROOT);
            String paramName = ELEMENT_PARAMS.get(type);
            if (paramName == null) {
                throw new IllegalArgumentException("Unsupported Instant Experience elementType: " + element.elementType());
            }
            JsonNode payload = jsonObject(element.payloadJson(), "payloadJson");
            prepared.add(new PreparedElement(type, Map.of(paramName, payload)));
        }
        return prepared;
    }

    private JsonNode jsonObject(String value, String fieldName) {
        String json = requireText(value, fieldName);
        try {
            JsonNode node = objectMapper.readTree(json);
            if (!node.isObject()) {
                throw new IllegalArgumentException(fieldName + " must be a JSON object");
            }
            return node;
        } catch (JsonProcessingException exception) {
            throw new IllegalArgumentException(fieldName + " must be valid JSON", exception);
        }
    }

    private String toJson(Object value) {
        try {
            return objectMapper.writeValueAsString(value);
        } catch (JsonProcessingException exception) {
            return "{}";
        }
    }

    private static void putIfText(Map<String, Object> target, String key, String value) {
        if (hasText(value)) {
            target.put(key, value.trim());
        }
    }

    private static void putIfNotNull(Map<String, Object> target, String key, Object value) {
        if (value != null) {
            target.put(key, value);
        }
    }

    private static String firstText(String first, String second, String fieldName) {
        if (hasText(first)) {
            return first.trim();
        }
        return requireText(second, fieldName);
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

    private static String normalizedText(String value) {
        return hasText(value) ? value.trim() : null;
    }

    private record PreparedElement(String type, Map<String, Object> payload) {

        Map<String, Object> audit() {
            return Map.of("elementType", type, "payload", payload);
        }
    }
}
