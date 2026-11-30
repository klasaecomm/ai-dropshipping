package dev.aidropshipping.metaadsexchange.web.dto;

import dev.aidropshipping.metaadsexchange.meta.domain.MetaCreativeFormat;

import java.util.UUID;

/**
 * Nowa reklama w ISTNIEJĄCYM zestawie. Plik pochodzi z biblioteki kreacji panelu
 * (produkt + kreacja + adres gotowej wersji); serwer sam go pobiera i wgrywa do Meta.
 */
public record MetaAdAppendRequest(
        String name,
        /** ACTIVE albo PAUSED; brak = PAUSED. */
        String status,
        UUID productId,
        MetaAdAppendCreativeRequest creative
) {
    public record MetaAdAppendCreativeRequest(
            String name,
            String headline,
            String primaryText,
            String description,
            String cta,
            String landingUrl,
            /** SINGLE_IMAGE albo SINGLE_VIDEO. */
            MetaCreativeFormat format,
            UUID libraryCreativeId,
            String renderUrl,
            /** Opcjonalnie: sha256 pliku, jaki widział panel; różnica = odmowa. */
            String checksum,
            /** Opcjonalnie: Strona na Facebooku reklamy (np. Strona marki); brak = Strona konta reklamowego. */
            String pageId
    ) {
        public MetaAdAppendCreativeRequest(
                String name,
                String headline,
                String primaryText,
                String description,
                String cta,
                String landingUrl,
                MetaCreativeFormat format,
                UUID libraryCreativeId,
                String renderUrl,
                String checksum
        ) {
            this(name, headline, primaryText, description, cta, landingUrl, format, libraryCreativeId, renderUrl, checksum, null);
        }

        public MetaAdAppendCreativeRequest withPageId(String value) {
            return new MetaAdAppendCreativeRequest(name, headline, primaryText, description, cta, landingUrl, format,
                    libraryCreativeId, renderUrl, checksum, value);
        }
    }
}
