package dev.aidropshipping.metaadsexchange.meta.application;

import com.facebook.ads.sdk.AdCreative;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import dev.aidropshipping.metaadsexchange.config.meta.MetaBusinessSdkProperties;
import dev.aidropshipping.metaadsexchange.web.dto.MetaAdManagementUpdateRequest;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;

class MetaAccountCampaignManagementServiceTests {

    private final ObjectMapper objectMapper = new ObjectMapper().findAndRegisterModules();
    private final MetaAccountCampaignManagementService service = new MetaAccountCampaignManagementService(
            mock(MetaAccountService.class),
            mock(MetaApiContextFactory.class),
            new MetaBusinessSdkProperties(null, null, null, null, null, false, true, true, false, null, 0),
            mock(MetaApiRateLimiter.class),
            mock(MetaCampaignCacheService.class),
            objectMapper
    );

    @Test
    void liveAdSetReadVerifiesActualAccountEvenWhenTokenCanAccessAnotherAccount() throws Exception {
        var accounts = mock(MetaAccountService.class);
        var limiter = mock(MetaApiRateLimiter.class);
        pacedThrough(limiter);
        var account = dev.aidropshipping.metaadsexchange.meta.persistence.MetaAccountEntity.create(
                dev.aidropshipping.metaadsexchange.meta.persistence.MetaAccountEntity.MetaAccountCreation.builder()
                        .ownerUserId("owner").name("test").metaAccountId("act_123").encryptedAccessToken("test-only").build());
        org.mockito.Mockito.when(accounts.getForRemoteCall(account.getId(),"owner")).thenReturn(account);
        var service = new MetaAccountCampaignManagementService(accounts, mock(MetaApiContextFactory.class),
                new MetaBusinessSdkProperties(null,null,null,null,null,false,true,true,false,null,0), limiter,
                mock(MetaCampaignCacheService.class),objectMapper);
        var foreign = new com.facebook.ads.sdk.AdSet().setFieldAccountId("456");
        org.mockito.Mockito.when(limiter.call(org.mockito.ArgumentMatchers.eq(account),org.mockito.ArgumentMatchers.eq("adset.get"),org.mockito.ArgumentMatchers.any()))
                .thenReturn(foreign);
        org.assertj.core.api.Assertions.assertThatThrownBy(() -> service.getAdSet(account.getId(),"owner","adset"))
                .isInstanceOf(IllegalArgumentException.class).hasMessageContaining("selected account");
        org.mockito.Mockito.when(limiter.call(org.mockito.ArgumentMatchers.eq(account),org.mockito.ArgumentMatchers.eq("adset.get"),org.mockito.ArgumentMatchers.any()))
                .thenReturn(new com.facebook.ads.sdk.AdSet().setFieldId("adset").setFieldAccountId("123"));
        assertThat(service.getAdSet(account.getId(),"owner","adset")).isNotNull();
    }

    @Test
    void foreignCampaignAdsetAndAdAreRejectedBeforeConstructingAnyWriteRequest() throws Exception {
        var accounts = mock(MetaAccountService.class);
        var limiter = mock(MetaApiRateLimiter.class);
        pacedThrough(limiter);
        var contexts = mock(MetaApiContextFactory.class);
        var account = dev.aidropshipping.metaadsexchange.meta.persistence.MetaAccountEntity.create(
                dev.aidropshipping.metaadsexchange.meta.persistence.MetaAccountEntity.MetaAccountCreation.builder()
                        .ownerUserId("owner").name("test").metaAccountId("act_123").encryptedAccessToken("test-only").build());
        org.mockito.Mockito.when(accounts.getForRemoteCall(account.getId(),"owner")).thenReturn(account);
        var service = new MetaAccountCampaignManagementService(accounts, contexts,
                new MetaBusinessSdkProperties(null,null,null,null,null,false,true,true,false,null,0), limiter,
                mock(MetaCampaignCacheService.class),objectMapper);
        var foreignCampaign = mock(com.facebook.ads.sdk.Campaign.class);
        var foreignAd = mock(com.facebook.ads.sdk.Ad.class);
        org.mockito.Mockito.when(foreignCampaign.getFieldAccountId()).thenReturn("456");
        org.mockito.Mockito.when(foreignAd.getFieldAccountId()).thenReturn("456");
        org.mockito.Mockito.when(limiter.call(org.mockito.ArgumentMatchers.eq(account),org.mockito.ArgumentMatchers.eq("campaign.get"),org.mockito.ArgumentMatchers.any()))
                .thenReturn(foreignCampaign);
        org.mockito.Mockito.when(limiter.call(org.mockito.ArgumentMatchers.eq(account),org.mockito.ArgumentMatchers.eq("adset.get"),org.mockito.ArgumentMatchers.any()))
                .thenReturn(new com.facebook.ads.sdk.AdSet().setFieldAccountId("456"));
        org.mockito.Mockito.when(limiter.call(org.mockito.ArgumentMatchers.eq(account),org.mockito.ArgumentMatchers.eq("ad.get"),org.mockito.ArgumentMatchers.any()))
                .thenReturn(foreignAd);
        org.assertj.core.api.Assertions.assertThatThrownBy(() -> service.updateCampaign(account.getId(),"owner","campaign",
                new dev.aidropshipping.metaadsexchange.web.dto.MetaCampaignManagementUpdateRequest(null,"PAUSED",null,null,null)))
                .isInstanceOf(IllegalArgumentException.class).hasMessageContaining("selected account");
        org.assertj.core.api.Assertions.assertThatThrownBy(() -> service.updateAdSet(account.getId(),"owner","adset",
                new dev.aidropshipping.metaadsexchange.web.dto.MetaAdSetManagementUpdateRequest(null,"PAUSED",null,null)))
                .isInstanceOf(IllegalArgumentException.class).hasMessageContaining("selected account");
        org.assertj.core.api.Assertions.assertThatThrownBy(() -> service.updateAd(account.getId(),"owner","ad",
                new MetaAdManagementUpdateRequest(null,"PAUSED",null,null,null,null,null)))
                .isInstanceOf(IllegalArgumentException.class).hasMessageContaining("selected account");
        org.mockito.Mockito.verifyNoInteractions(contexts);
    }

    @Test
    void adCreativeEditPatchesCopyFieldsButKeepsExistingImageHash() throws Exception {
        AdCreative creative = new AdCreative();
        creative.setFieldObjectStorySpec("""
                {
                  "page_id": "1000000000000005",
                  "link_data": {
                    "image_hash": "original-image-hash",
                    "message": "Old primary",
                    "name": "Old headline",
                    "description": "Old description",
                    "link": "https://old.example",
                    "call_to_action": {
                      "type": "LEARN_MORE",
                      "value": {
                        "link": "https://old.example"
                      }
                    }
                  }
                }
                """);

        String patched = service.patchObjectStorySpec(creative, new MetaAdManagementUpdateRequest(
                null,
                null,
                "New primary",
                "New headline",
                "New description",
                "https://new.example",
                "SHOP_NOW"
        ));

        JsonNode linkData = objectMapper.readTree(patched).path("link_data");
        assertThat(linkData.path("image_hash").asText()).isEqualTo("original-image-hash");
        assertThat(linkData.path("message").asText()).isEqualTo("New primary");
        assertThat(linkData.path("name").asText()).isEqualTo("New headline");
        assertThat(linkData.path("description").asText()).isEqualTo("New description");
        assertThat(linkData.path("link").asText()).isEqualTo("https://new.example");
        assertThat(linkData.path("call_to_action").path("type").asText()).isEqualTo("SHOP_NOW");
        assertThat(linkData.path("call_to_action").path("value").path("link").asText())
                .isEqualTo("https://new.example");
    }

    @Test
    void carouselAdCreativeEditKeepsChildAttachmentAssetsAndUpdatesCardLinks() throws Exception {
        AdCreative creative = new AdCreative();
        creative.setFieldObjectStorySpec("""
                {
                  "page_id": "1000000000000005",
                  "link_data": {
                    "message": "Old primary",
                    "name": "Old headline",
                    "description": "Old description",
                    "link": "https://old.example",
                    "child_attachments": [
                      {
                        "image_hash": "card-image-1",
                        "name": "Old card",
                        "description": "Old card description",
                        "link": "https://old-card.example"
                      }
                    ]
                  }
                }
                """);

        String patched = service.patchObjectStorySpec(creative, new MetaAdManagementUpdateRequest(
                null,
                null,
                "New primary",
                "New headline",
                "New description",
                "https://new.example",
                "LEARN_MORE"
        ));

        JsonNode card = objectMapper.readTree(patched)
                .path("link_data")
                .path("child_attachments")
                .path(0);
        assertThat(card.path("image_hash").asText()).isEqualTo("card-image-1");
        assertThat(card.path("name").asText()).isEqualTo("New headline");
        assertThat(card.path("description").asText()).isEqualTo("New description");
        assertThat(card.path("link").asText()).isEqualTo("https://new.example");
        assertThat(card.path("call_to_action").path("type").asText()).isEqualTo("LEARN_MORE");
    }

    /** withManagementPacing only bounds local permit waits; with a mocked limiter the change itself runs unchanged. */
    private static void pacedThrough(MetaApiRateLimiter limiter) {
        try {
            org.mockito.Mockito.when(limiter.withManagementPacing(org.mockito.ArgumentMatchers.any()))
                    .thenAnswer(inv -> ((MetaApiCall<?>) inv.getArgument(0)).execute());
        } catch (com.facebook.ads.sdk.APIException impossible) { throw new IllegalStateException(impossible); }
    }
}
