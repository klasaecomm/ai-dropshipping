package dev.aidropshipping.metaadsexchange.web.dto;

import java.util.List;

public record MetaPlacementRequest(
        List<String> publisherPlatforms,
        List<String> facebookPositions,
        List<String> instagramPositions,
        List<String> messengerPositions,
        List<String> audienceNetworkPositions
) {
}
