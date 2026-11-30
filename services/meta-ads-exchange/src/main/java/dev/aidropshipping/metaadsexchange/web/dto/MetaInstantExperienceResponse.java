package dev.aidropshipping.metaadsexchange.web.dto;

import java.time.Instant;
import java.util.UUID;

public record MetaInstantExperienceResponse(
        UUID id,
        UUID metaAccountId,
        String pageId,
        String metaCanvasId,
        String name,
        String backgroundColor,
        Boolean published,
        Boolean hidden,
        String elementIdsJson,
        String status,
        String lastError,
        Instant createdAt,
        Instant updatedAt
) {
}
