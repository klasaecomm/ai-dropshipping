package dev.aidropshipping.metaadsexchange.meta.web;
import org.junit.jupiter.api.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.annotation.*;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.config.annotation.method.configuration.EnableMethodSecurity;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.test.context.junit.jupiter.SpringJUnitConfig;
import dev.aidropshipping.metaadsexchange.meta.application.MetaPartialLaunchResolutionService;
import dev.aidropshipping.metaadsexchange.security.*;
import java.util.*;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;
@SpringJUnitConfig(MetaPartialLaunchResolutionControllerTests.Config.class)
class MetaPartialLaunchResolutionControllerTests {
    @Test void reviewProofSurvivesHttpSerializationAndStoredReviewRoundTrip() throws Exception {
        var storedMapper=new com.fasterxml.jackson.databind.ObjectMapper();
        var report=new dev.aidropshipping.metaadsexchange.meta.application.MetaPartialLaunchVerifier.Report("CLOSE_PARTIAL",null,"100",
                storedMapper.readTree("{\"status\":\"PAUSED\"}"),storedMapper.readTree("{\"campaignId\":\"100\",\"status\":\"PAUSED\",\"ads\":[],\"abandonedUnconfirmedAdSteps\":[\"step\"]}"),"Reviewed");
        String http=new tools.jackson.databind.json.JsonMapper().writeValueAsString(report);
        var body=storedMapper.readTree(http);
        assertThat(body.path("expected").path("status").asText()).isEqualTo("PAUSED");
        assertThat(body.path("observed").path("campaignId").asText()).isEqualTo("100");
        assertThat(body.path("observed").path("ads").isArray()).isTrue();
        assertThat(body.path("observed").has("nodeType")).isFalse();
        assertThat(storedMapper.readValue(storedMapper.writeValueAsString(report),dev.aidropshipping.metaadsexchange.meta.application.MetaPartialLaunchVerifier.Report.class)).isEqualTo(report);
    }
    @Autowired MetaPartialLaunchResolutionController controller;
    @Autowired MetaPartialLaunchResolutionService service;
    @Autowired CurrentUserProvider users;
    @AfterEach void clear(){SecurityContextHolder.clearContext();reset(service,users);}
    void role(String value){SecurityContextHolder.getContext().setAuthentication(new UsernamePasswordAuthenticationToken("owner","unused",List.of(new SimpleGrantedAuthority("ROLE_"+value))));}
    @Test void viewerReadsHistoryButCannotPrepareOrAccept(){
        role("META_ADS_VIEWER");var account=UUID.randomUUID();var request=UUID.randomUUID();when(users.currentUser()).thenReturn(new AuthenticatedUser("owner"));when(service.history(account,"owner",request)).thenReturn(List.of());
        assertThat(controller.history(account,request).getHeaders().getCacheControl()).isEqualTo("no-store");
        assertThatThrownBy(()->controller.prepare(account,request,null)).isInstanceOf(org.springframework.security.access.AccessDeniedException.class);
        assertThatThrownBy(()->controller.accept(account,request,null)).isInstanceOf(org.springframework.security.access.AccessDeniedException.class);
        verify(service).history(account,"owner",request);verifyNoMoreInteractions(service);
    }
    @Test void buyerUsesAuthenticatedOwnerAndExactSelection(){
        role("META_ADS_BUYER");var account=UUID.randomUUID();var request=UUID.randomUUID();when(users.currentUser()).thenReturn(new AuthenticatedUser("owner"));
        var input=new MetaPartialLaunchResolutionService.Selection("CLOSE_PARTIAL",null,null);
        assertThat(controller.prepare(account,request,input).getHeaders().getCacheControl()).isEqualTo("no-store");verify(service).prepare(account,"owner",request,input);
    }
    @Configuration @EnableMethodSecurity static class Config {
        @Bean MetaPartialLaunchResolutionService service(){return mock(MetaPartialLaunchResolutionService.class);}
        @Bean CurrentUserProvider users(){return mock(CurrentUserProvider.class);}
        @Bean MetaPartialLaunchResolutionController controller(MetaPartialLaunchResolutionService s,CurrentUserProvider u){return new MetaPartialLaunchResolutionController(s,u);}
    }
}
