package dev.aidropshipping.metaadsexchange.web.dto;

import java.math.BigDecimal;

public record MetaLookalikeAudienceCreateRequest(
        String name,
        String originAudienceId,
        String country,
        BigDecimal ratio
) {
}
