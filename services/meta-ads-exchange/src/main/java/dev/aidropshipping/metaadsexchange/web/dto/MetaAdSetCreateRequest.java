package dev.aidropshipping.metaadsexchange.web.dto;

import java.util.List;

/**
 * Nowy zestaw reklam w ISTNIEJĄCEJ kampanii (poza pełnym startem). Cel i obiekt promowany
 * bierze się z kampanii i konta (piksel), kraje idą wprost jako lista kodów ISO.
 * Reklamy w {@code ads} powstają tą samą drogą, co dodanie reklamy do zestawu:
 * plik z biblioteki kreacji panelu → import do Meta → kreacja → reklama.
 */
public record MetaAdSetCreateRequest(
        String name,
        /** Kody ISO 3166-1 alpha-2, co najmniej jeden. */
        List<String> countries,
        /** W najmniejszych jednostkach waluty konta (grosze). */
        Long dailyBudget,
        /** ACTIVE albo PAUSED; brak = PAUSED. Reklamy bez własnego statusu dziedziczą ten. */
        String status,
        String optimizationGoal,
        String promotedObjectJson,
        MetaPlacementRequest placement,
        List<MetaAdAppendRequest> ads,
        /**
         * Zapisane grupy odbiorców z konta (custom albo lookalike) — identyfikatory Meta.
         *
         * Puste znaczy targetowanie szerokie: sam kraj. Grupa zawęża je dodatkowo i jest
         * jedynym powodem, dla którego dwa zestawy na ten sam rynek mają sens obok siebie.
         */
        List<String> audienceIds,
        /**
         * Strona na Facebooku, z której idą reklamy tego zestawu (np. Strona marki produktu).
         * Reklama bez własnej Strony w kreacji dostaje tę. Brak = Strona konta reklamowego.
         */
        String pageId
) {
    public MetaAdSetCreateRequest(
            String name,
            List<String> countries,
            Long dailyBudget,
            String status,
            String optimizationGoal,
            String promotedObjectJson,
            MetaPlacementRequest placement,
            List<MetaAdAppendRequest> ads,
            List<String> audienceIds
    ) {
        this(name, countries, dailyBudget, status, optimizationGoal, promotedObjectJson, placement, ads, audienceIds, null);
    }

    public MetaAdSetCreateRequest(
            String name,
            List<String> countries,
            Long dailyBudget,
            String status,
            String optimizationGoal,
            String promotedObjectJson,
            MetaPlacementRequest placement,
            List<MetaAdAppendRequest> ads
    ) {
        this(name, countries, dailyBudget, status, optimizationGoal, promotedObjectJson, placement, ads, null, null);
    }
}
