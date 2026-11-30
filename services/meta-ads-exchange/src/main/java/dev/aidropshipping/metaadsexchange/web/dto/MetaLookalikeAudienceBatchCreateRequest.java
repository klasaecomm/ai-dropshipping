package dev.aidropshipping.metaadsexchange.web.dto;

import java.math.BigDecimal;
import java.util.List;

public record MetaLookalikeAudienceBatchCreateRequest(
        String namePrefix,
        String originAudienceId,
        List<String> countries,
        BigDecimal ratio
) {
}
