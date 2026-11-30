package dev.aidropshipping.bffaimarketing.aliexpress;

import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.util.Map;
import org.mapstruct.Mapper;
import org.mapstruct.Mapping;

@Mapper(componentModel = "spring")
interface AliExpressProductFulfillmentEventMapper {

    ObjectMapper OBJECT_MAPPER = new ObjectMapper();

    @Mapping(target = "eventId", source = "id")
    @Mapping(target = "details", expression = "java(readDetails(entity.getDetailsPayload()))")
    AliExpressProductFulfillmentEventResponse toResponse(AliExpressProductFulfillmentEventEntity entity);

    default Map<String, Object> readDetails(String payload) {
        if (payload == null || payload.isBlank()) {
            return Map.of();
        }
        try {
            return OBJECT_MAPPER.readValue(payload, new TypeReference<>() {
            });
        } catch (Exception exception) {
            return Map.of("unreadable", true);
        }
    }
}
