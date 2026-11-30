package dev.aidropshipping.metaadsexchange.web.dto;

import java.util.List;

public record MetaConversionBatchRequest(
        String pixelId,
        String datasetId,
        String eventSourceChannel,
        String testEventCode,
        List<MetaConversionEventRequest> events
) {
    public MetaConversionBatchRequest(String pixelId, String testEventCode, List<MetaConversionEventRequest> events) {
        this(pixelId, null, null, testEventCode, events);
    }
}
