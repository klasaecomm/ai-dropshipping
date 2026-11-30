package dev.aidropshipping.metaadsexchange.meta.application;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import dev.aidropshipping.metaadsexchange.web.dto.MetaBusinessDiscoveryRequest;

import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

class MetaBusinessDiscoveryServiceTests {

    private final MetaGraphApiClient graphApiClient = mock(MetaGraphApiClient.class);
    private final MetaBusinessDiscoveryService service = new MetaBusinessDiscoveryService(
            graphApiClient,
            new ObjectMapper()
    );

    @Test
    void discoversBusinessCenterWorkspaceWithoutReturningAccessToken() {
        when(graphApiClient.get(eq("/me"), eq("token-secret"), any()))
                .thenReturn("{\"id\":\"user-1\",\"name\":\"Demo User\"}");
        when(graphApiClient.get(eq("/me/businesses"), eq("token-secret"), any()))
                .thenReturn("{\"data\":[{\"id\":\"biz-1\",\"name\":\"Business\"}]}");
        when(graphApiClient.get(eq("/me/adaccounts"), eq("token-secret"), any()))
                .thenReturn("{\"data\":[{\"id\":\"act_1\",\"name\":\"Personal\",\"account_id\":\"1\",\"currency\":\"PLN\",\"timezone_name\":\"Europe/Warsaw\"}]}");
        when(graphApiClient.get(eq("/me/accounts"), eq("token-secret"), any()))
                .thenReturn("{\"data\":[{\"id\":\"page-user\",\"name\":\"User page\"}]}");
        when(graphApiClient.get(eq("/biz-1/owned_ad_accounts"), eq("token-secret"), any()))
                .thenReturn("{\"data\":[{\"id\":\"act_2\",\"name\":\"Owned\",\"account_id\":\"2\",\"account_status\":1,\"currency\":\"PLN\",\"timezone_name\":\"Europe/Warsaw\"}]}");
        when(graphApiClient.get(eq("/biz-1/client_ad_accounts"), eq("token-secret"), any()))
                .thenReturn("{\"data\":[]}");
        when(graphApiClient.get(eq("/biz-1/owned_pages"), eq("token-secret"), any()))
                .thenReturn("{\"data\":[{\"id\":\"page-1\",\"name\":\"Main page\"}]}");
        when(graphApiClient.get(eq("/biz-1/client_pages"), eq("token-secret"), any()))
                .thenReturn("{\"data\":[]}");
        when(graphApiClient.get(eq("/biz-1/owned_pixels"), eq("token-secret"), any()))
                .thenReturn("{\"data\":[{\"id\":\"pixel-1\",\"name\":\"Pixel\"}]}");
        when(graphApiClient.get(eq("/biz-1/owned_product_catalogs"), eq("token-secret"), any()))
                .thenReturn("{\"data\":[{\"id\":\"catalog-1\",\"name\":\"Catalog\",\"vertical\":\"commerce\"}]}");
        when(graphApiClient.get(eq("/biz-1/client_product_catalogs"), eq("token-secret"), any()))
                .thenThrow(new IllegalStateException("permission denied"));

        Map<String, Object> response = service.discover(new MetaBusinessDiscoveryRequest("token-secret"));

        assertThat(response.toString()).doesNotContain("token-secret");
        assertThat((Map<String, Object>) response.get("user")).containsEntry("id", "user-1");
        assertThat((List<Map<String, Object>>) response.get("businesses"))
                .extracting(item -> item.get("id"))
                .containsExactly("biz-1");
        assertThat((List<Map<String, Object>>) response.get("adAccounts"))
                .extracting(item -> item.get("metaAccountId"))
                .contains("act_1", "act_2");
        assertThat((List<Map<String, Object>>) response.get("pages"))
                .extracting(item -> item.get("id"))
                .contains("page-user", "page-1");
        assertThat((List<Map<String, Object>>) response.get("pixels"))
                .extracting(item -> item.get("id"))
                .containsExactly("pixel-1");
        assertThat((List<Map<String, Object>>) response.get("catalogs"))
                .extracting(item -> item.get("id"))
                .containsExactly("catalog-1");
        assertThat((List<Map<String, Object>>) response.get("partialErrors"))
                .extracting(item -> item.get("scope"))
                .contains("business_client_product_catalogs:biz-1");
    }
}
