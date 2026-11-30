package dev.aidropshipping.metaadsexchange.meta.web;
import org.junit.jupiter.api.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.annotation.*;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.config.annotation.method.configuration.EnableMethodSecurity;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.test.context.junit.jupiter.SpringJUnitConfig;
import dev.aidropshipping.metaadsexchange.meta.application.*;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAccountEntity;
import dev.aidropshipping.metaadsexchange.security.*;
import java.util.*;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;
@SpringJUnitConfig(MetaPagePromotionControllerTests.Config.class)
class MetaPagePromotionControllerTests {
    @Autowired MetaAccountController controller;
    @Autowired MetaAccountService accounts;
    @Autowired MetaPagePromotionService promotion;
    @Autowired MetaPageAccessService access;
    @Autowired CurrentUserProvider users;
    @AfterEach void clear(){SecurityContextHolder.clearContext();reset(accounts,promotion,access,users);}
    void role(String value){SecurityContextHolder.getContext().setAuthentication(new UsernamePasswordAuthenticationToken("owner","unused",List.of(new SimpleGrantedAuthority("ROLE_"+value))));}
    @Test void viewerReadsOnlyOwnedAccountAndResponseCannotBeCached(){
        role("META_ADS_VIEWER");var id=UUID.randomUUID();var account=mock(MetaAccountEntity.class);
        when(users.currentUser()).thenReturn(new AuthenticatedUser("owner"));when(accounts.getForRemoteCall(id,"owner")).thenReturn(account);
        assertThat(controller.pagePromotion(id,null).getHeaders().getCacheControl()).isEqualTo("no-store");
        verify(accounts).getForRemoteCall(id,"owner");verify(promotion).check(account,null);verifyNoMoreInteractions(accounts,promotion);
    }
    @Test void brandPageIsCheckedForTheSameOwnedAccount(){
        role("META_ADS_VIEWER");var id=UUID.randomUUID();var account=mock(MetaAccountEntity.class);
        when(users.currentUser()).thenReturn(new AuthenticatedUser("owner"));when(accounts.getForRemoteCall(id,"owner")).thenReturn(account);
        controller.pagePromotion(id,"1000000000000001");
        verify(promotion).check(account,"1000000000000001");verifyNoMoreInteractions(promotion);
    }
    @Test void unauthorizedRoleCannotTriggerProviderRead(){
        role("OTHER");assertThatThrownBy(()->controller.pagePromotion(UUID.randomUUID(),null)).isInstanceOf(org.springframework.security.access.AccessDeniedException.class);
        verifyNoInteractions(accounts,promotion);
    }
    @Test void foreignAccountIsRejectedBeforeProviderRead(){
        role("META_ADS_BUYER");var id=UUID.randomUUID();when(users.currentUser()).thenReturn(new AuthenticatedUser("owner"));
        when(accounts.getForRemoteCall(id,"owner")).thenThrow(new MetaResourceNotFoundException("missing"));
        assertThatThrownBy(()->controller.pagePromotion(id,null)).isInstanceOf(MetaResourceNotFoundException.class);verifyNoInteractions(promotion);
    }
    @Test void viewerCannotGrantAccess(){
        role("META_ADS_VIEWER");
        assertThatThrownBy(()->controller.ensurePageAccess(UUID.randomUUID(),"99999")).isInstanceOf(org.springframework.security.access.AccessDeniedException.class);
        verifyNoInteractions(accounts,access);
    }
    @Test void adminPreparesAccessOnlyForItsOwnedAccount(){
        role("META_ADS_ADMIN");var id=UUID.randomUUID();var account=mock(MetaAccountEntity.class);
        when(users.currentUser()).thenReturn(new AuthenticatedUser("owner"));when(accounts.getForRemoteCall(id,"owner")).thenReturn(account);
        assertThat(controller.ensurePageAccess(id,"99999").getHeaders().getCacheControl()).isEqualTo("no-store");
        verify(accounts).getForRemoteCall(id,"owner");verify(access).ensure(account,"99999");
    }
    @Configuration @EnableMethodSecurity static class Config {
        @Bean MetaAccountService accounts(){return mock(MetaAccountService.class);}
        @Bean MetaPagePromotionService promotion(){return mock(MetaPagePromotionService.class);}
        @Bean MetaPageAccessService access(){return mock(MetaPageAccessService.class);}
        @Bean CurrentUserProvider users(){return mock(CurrentUserProvider.class);}
        @Bean MetaAccountController controller(MetaAccountService a,CurrentUserProvider u,MetaPagePromotionService p,MetaPageAccessService access){return new MetaAccountController(a,u,mock(MetaResponseMapper.class),p,access);}
    }
}
