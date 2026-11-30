package dev.aidropshipping.metaadsexchange.web.dto;

import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;

public record MetaConversionDeduplicationReportResponse(
        UUID metaAccountId,
        Instant from,
        Instant to,
        long eventsWithEventId,
        long uniqueEventIds,
        long duplicatedEventIds,
        long browserServerMatchedEventIds,
        List<DeduplicationEventGroup> groups
) {
    public record DeduplicationEventGroup(
            String sourceId,
            String eventName,
            String eventId,
            long totalEvents,
            Map<String, Long> channelCounts,
            Map<String, Long> statusCounts,
            boolean browserServerMatched
    ) {
    }
}
