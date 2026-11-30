package dev.aidropshipping.metaadsexchange.web.dto;

import java.util.List;

public record MetaInstantExperienceCreateRequest(
        String name,
        String pageId,
        String backgroundColor,
        Boolean published,
        Boolean hidden,
        Boolean enableSwipeToOpen,
        List<MetaInstantExperienceElementRequest> elements
) {
}
