package dev.aidropshipping.metaadsexchange.web.dto;

import java.util.List;

public record MetaTargetingSearchResponse(
        String id,
        String name,
        String type,
        List<String> path,
        Long audienceSizeLowerBound,
        Long audienceSizeUpperBound
) {
}
