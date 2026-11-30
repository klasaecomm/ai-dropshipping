package dev.aidropshipping.metaadsexchange.web.dto;

import java.util.List;

public record MetaAudienceUserUploadRequest(
        List<String> schema,
        List<List<String>> data
) {
}
