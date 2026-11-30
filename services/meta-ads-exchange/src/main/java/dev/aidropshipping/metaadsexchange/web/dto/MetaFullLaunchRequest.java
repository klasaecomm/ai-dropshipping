package dev.aidropshipping.metaadsexchange.web.dto;

import dev.aidropshipping.metaadsexchange.automation.domain.CampaignPreset;
import dev.aidropshipping.metaadsexchange.meta.domain.MetaCampaignType;

import java.util.List;

public record MetaFullLaunchRequest(
        String name,
        String brandId,
        String productId,
        MetaCampaignType campaignType,
        CampaignPreset preset,
        List<MetaFullLaunchAdSetRequest> adSets,
        List<MetaFullLaunchCreativeRequest> creatives,
        List<MetaFullLaunchAdRequest> ads,
        Boolean publish,
        String productCatalogId,
        String productSetId,
        String idempotencyKey,
        @com.fasterxml.jackson.annotation.JsonInclude(com.fasterxml.jackson.annotation.JsonInclude.Include.NON_NULL)
        java.util.Map<java.util.UUID, MetaLibraryAssetRequest> libraryAssets,
        /**
         * Strona na Facebooku, z której idą wszystkie reklamy kampanii (object_story_spec.page_id),
         * np. Strona marki produktu. Brak = Strona konta reklamowego (dotychczasowe zachowanie).
         * NON_NULL: zapisane wcześniej zlecenia bez Strony serializują się bez zmian (idempotencja).
         */
        @com.fasterxml.jackson.annotation.JsonInclude(com.fasterxml.jackson.annotation.JsonInclude.Include.NON_NULL)
        String pageId
) {
    public MetaFullLaunchRequest(String name, String brandId, String productId, MetaCampaignType campaignType,
            CampaignPreset preset, List<MetaFullLaunchAdSetRequest> adSets, List<MetaFullLaunchCreativeRequest> creatives,
            List<MetaFullLaunchAdRequest> ads, Boolean publish, String productCatalogId, String productSetId, String idempotencyKey,
            java.util.Map<java.util.UUID, MetaLibraryAssetRequest> libraryAssets) {
        this(name,brandId,productId,campaignType,preset,adSets,creatives,ads,publish,productCatalogId,productSetId,idempotencyKey,libraryAssets,null);
    }
    public MetaFullLaunchRequest(String name, String brandId, String productId, MetaCampaignType campaignType,
            CampaignPreset preset, List<MetaFullLaunchAdSetRequest> adSets, List<MetaFullLaunchCreativeRequest> creatives,
            List<MetaFullLaunchAdRequest> ads, Boolean publish, String productCatalogId, String productSetId, String idempotencyKey) {
        this(name,brandId,productId,campaignType,preset,adSets,creatives,ads,publish,productCatalogId,productSetId,idempotencyKey,null,null);
    }
    public MetaFullLaunchRequest withLibraryAssets(java.util.Map<java.util.UUID, MetaLibraryAssetRequest> value) {
        return new MetaFullLaunchRequest(name,brandId,productId,campaignType,preset,adSets,creatives,ads,publish,productCatalogId,productSetId,idempotencyKey,value,pageId);
    }
    public MetaFullLaunchRequest withResolvedCreatives(List<MetaFullLaunchCreativeRequest> value) {
        return new MetaFullLaunchRequest(name,brandId,productId,campaignType,preset,adSets,value,ads,publish,productCatalogId,productSetId,idempotencyKey,null,pageId);
    }
    public MetaFullLaunchRequest withPageId(String value) {
        return new MetaFullLaunchRequest(name,brandId,productId,campaignType,preset,adSets,creatives,ads,publish,productCatalogId,productSetId,idempotencyKey,libraryAssets,value);
    }
    public MetaFullLaunchRequest(
            String name,
            String brandId,
            String productId,
            MetaCampaignType campaignType,
            CampaignPreset preset,
            List<MetaFullLaunchAdSetRequest> adSets,
            List<MetaFullLaunchCreativeRequest> creatives,
            List<MetaFullLaunchAdRequest> ads
    ) {
        this(name, brandId, productId, campaignType, preset, adSets, creatives, ads, false, null, null, null);
    }

    public MetaFullLaunchRequest(
            String name,
            String brandId,
            String productId,
            MetaCampaignType campaignType,
            CampaignPreset preset,
            List<MetaFullLaunchAdSetRequest> adSets,
            List<MetaFullLaunchCreativeRequest> creatives,
            List<MetaFullLaunchAdRequest> ads,
            Boolean publish
    ) {
        this(name, brandId, productId, campaignType, preset, adSets, creatives, ads, publish, null, null, null);
    }

    public MetaFullLaunchRequest(
            String name,
            String brandId,
            String productId,
            MetaCampaignType campaignType,
            CampaignPreset preset,
            List<MetaFullLaunchAdSetRequest> adSets,
            List<MetaFullLaunchCreativeRequest> creatives,
            List<MetaFullLaunchAdRequest> ads,
            Boolean publish,
            String productCatalogId,
            String productSetId
    ) {
        this(name, brandId, productId, campaignType, preset, adSets, creatives, ads, publish, productCatalogId, productSetId, null);
    }
}
