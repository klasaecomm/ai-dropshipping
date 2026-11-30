package dev.aidropshipping.metaadsexchange.web.dto;

import java.util.List;

/**
 * Wynik utworzenia zestawu: zestaw powstaje zawsze, reklamy każda z osobna — te, które padły,
 * wracają w {@code failures} z powodem, żeby panel mógł je pokazać i pozwolić ponowić.
 */
public record MetaAdSetCreateResponse(
        MetaAdSetResponse adSet,
        List<MetaAdResponse> ads,
        List<AdFailure> failures
) {
    public record AdFailure(String name, String message) {
    }
}
