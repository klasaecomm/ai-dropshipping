package dev.aidropshipping.metaadsexchange.meta.application;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import dev.aidropshipping.metaadsexchange.web.dto.MetaPlacementRequest;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

final class MetaPlacementSpecFactory {

    private static final Set<String> PUBLISHER_PLATFORMS = Set.of(
            "facebook",
            "instagram",
            "messenger",
            "audience_network"
    );
    private static final Set<String> FACEBOOK_POSITIONS = Set.of(
            "feed",
            "right_hand_column",
            "marketplace",
            "video_feeds",
            "search",
            "story",
            "facebook_reels",
            "facebook_reels_overlay",
            "instream_video"
    );
    private static final Set<String> INSTAGRAM_POSITIONS = Set.of(
            "stream",
            "story",
            "explore",
            "explore_home",
            "reels",
            "profile_feed",
            "ig_search"
    );
    private static final Set<String> MESSENGER_POSITIONS = Set.of("messenger_home", "story", "sponsored_messages");
    private static final Set<String> AUDIENCE_NETWORK_POSITIONS = Set.of(
            "classic",
            "instream_video",
            "rewarded_video"
    );

    private MetaPlacementSpecFactory() {
    }

    static String targeting(String targetingJson, MetaPlacementRequest placement, ObjectMapper objectMapper) {
        if (placement == null) {
            return hasText(targetingJson) ? targetingJson : null;
        }
        ObjectNode targeting = targetingObject(targetingJson, objectMapper);
        putArray(targeting, "publisher_platforms", placement.publisherPlatforms(), PUBLISHER_PLATFORMS, objectMapper);
        putArray(targeting, "facebook_positions", placement.facebookPositions(), FACEBOOK_POSITIONS, objectMapper);
        putArray(targeting, "instagram_positions", placement.instagramPositions(), INSTAGRAM_POSITIONS, objectMapper);
        putArray(targeting, "messenger_positions", placement.messengerPositions(), MESSENGER_POSITIONS, objectMapper);
        putArray(
                targeting,
                "audience_network_positions",
                placement.audienceNetworkPositions(),
                AUDIENCE_NETWORK_POSITIONS,
                objectMapper
        );
        return targeting.toString();
    }

    static Map<String, Object> customizationSpec(MetaPlacementRequest placement, ObjectMapper objectMapper) {
        if (placement == null) {
            return Map.of();
        }
        Map<String, Object> spec = new LinkedHashMap<>();
        putList(spec, "publisher_platforms", placement.publisherPlatforms(), PUBLISHER_PLATFORMS);
        putList(spec, "facebook_positions", placement.facebookPositions(), FACEBOOK_POSITIONS);
        putList(spec, "instagram_positions", placement.instagramPositions(), INSTAGRAM_POSITIONS);
        putList(spec, "messenger_positions", placement.messengerPositions(), MESSENGER_POSITIONS);
        putList(spec, "audience_network_positions", placement.audienceNetworkPositions(), AUDIENCE_NETWORK_POSITIONS);
        if (spec.isEmpty()) {
            throw new IllegalArgumentException("placement customization rule must define at least one placement dimension");
        }
        return spec;
    }

    static JsonNode customizationSpecJson(String customizationSpecJson, ObjectMapper objectMapper) {
        if (!hasText(customizationSpecJson)) {
            return null;
        }
        try {
            JsonNode node = objectMapper.readTree(customizationSpecJson);
            if (!node.isObject()) {
                throw new IllegalArgumentException("customizationSpecJson must be a JSON object");
            }
            return node;
        } catch (JsonProcessingException exception) {
            throw new IllegalArgumentException("customizationSpecJson must be valid JSON", exception);
        }
    }

    private static ObjectNode targetingObject(String targetingJson, ObjectMapper objectMapper) {
        if (!hasText(targetingJson)) {
            ObjectNode targeting = objectMapper.createObjectNode();
            ObjectNode geoLocations = objectMapper.createObjectNode();
            geoLocations.set("countries", array(objectMapper, List.of("PL")));
            targeting.set("geo_locations", geoLocations);
            return targeting;
        }
        try {
            JsonNode node = objectMapper.readTree(targetingJson);
            if (!node.isObject()) {
                throw new IllegalArgumentException("targetingJson must be a JSON object");
            }
            return (ObjectNode) node;
        } catch (JsonProcessingException exception) {
            throw new IllegalArgumentException("targetingJson must be valid JSON", exception);
        }
    }

    private static void putArray(
            ObjectNode target,
            String field,
            List<String> values,
            Set<String> allowed,
            ObjectMapper objectMapper
    ) {
        List<String> normalized = normalize(values, field, allowed);
        if (!normalized.isEmpty()) {
            target.set(field, array(objectMapper, normalized));
        }
    }

    private static void putList(Map<String, Object> target, String field, List<String> values, Set<String> allowed) {
        List<String> normalized = normalize(values, field, allowed);
        if (!normalized.isEmpty()) {
            target.put(field, normalized);
        }
    }

    private static List<String> normalize(List<String> values, String field, Set<String> allowed) {
        if (values == null) {
            return List.of();
        }
        return values.stream()
                .map(value -> requireText(value, field))
                .map(value -> value.trim().toLowerCase(Locale.ROOT))
                .peek(value -> validateAllowed(field, value, allowed))
                .distinct()
                .toList();
    }

    private static ArrayNode array(ObjectMapper objectMapper, List<String> values) {
        ArrayNode array = objectMapper.createArrayNode();
        values.forEach(array::add);
        return array;
    }

    private static void validateAllowed(String field, String value, Set<String> allowed) {
        if (!allowed.contains(value)) {
            throw new IllegalArgumentException(field + " contains unsupported placement value: " + value);
        }
    }

    private static String requireText(String value, String fieldName) {
        if (!hasText(value)) {
            throw new IllegalArgumentException(fieldName + " contains blank value");
        }
        return value;
    }

    private static boolean hasText(String value) {
        return value != null && !value.isBlank();
    }
}
