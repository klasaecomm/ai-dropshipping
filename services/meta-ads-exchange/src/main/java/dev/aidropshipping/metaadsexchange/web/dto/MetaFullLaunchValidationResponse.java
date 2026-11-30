package dev.aidropshipping.metaadsexchange.web.dto;

import java.util.List;

public record MetaFullLaunchValidationResponse(
        boolean valid,
        String message,
        List<String> warnings
) {
}
