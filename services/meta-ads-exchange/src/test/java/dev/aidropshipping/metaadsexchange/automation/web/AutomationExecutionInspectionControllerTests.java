package dev.aidropshipping.metaadsexchange.automation.web;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.config.annotation.method.configuration.EnableMethodSecurity;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.test.context.junit.jupiter.SpringJUnitConfig;
import dev.aidropshipping.metaadsexchange.automation.application.AutomationExecutionInspectionService;
import dev.aidropshipping.metaadsexchange.security.AuthenticatedUser;
import dev.aidropshipping.metaadsexchange.security.CurrentUserProvider;

import java.util.List;
import java.util.UUID;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;

@SpringJUnitConfig(AutomationExecutionInspectionControllerTests.Config.class)
class AutomationExecutionInspectionControllerTests {
    @Autowired AutomationExecutionInspectionController controller;
    @Autowired AutomationExecutionInspectionService inspections;
    @Autowired CurrentUserProvider users;
    @Autowired dev.aidropshipping.metaadsexchange.automation.application.AutomationExecutionRecoveryService recovery;
    @AfterEach void clear() { SecurityContextHolder.clearContext(); reset(inspections, users, recovery); }

    @Test void anonymousAndUnrelatedRolesCannotInspectExecutions() {
        var account = UUID.randomUUID(); var recommendation = UUID.randomUUID();
        assertThatThrownBy(() -> controller.get(account, recommendation)).isInstanceOf(RuntimeException.class);
        authenticate("PRODUCT_VIEWER");
        assertThatThrownBy(() -> controller.get(account, recommendation)).isInstanceOf(org.springframework.security.access.AccessDeniedException.class);
        verifyNoInteractions(inspections, users);
    }
    @Test void viewerReadsOwnScopeWithoutCachingOrMutation() {
        authenticate("META_ADS_VIEWER");
        var account = UUID.randomUUID(); var recommendation = UUID.randomUUID();
        when(users.currentUser()).thenReturn(new AuthenticatedUser("viewer-owner"));
        when(inspections.inspect(account,"viewer-owner",recommendation))
                .thenReturn(new AutomationExecutionInspectionService.Inspection(null,List.of()));
        var response = controller.get(account,recommendation);
        assertThat(response.getHeaders().getCacheControl()).isEqualTo("no-store");
        assertThat(response.getBody().execution()).isNull();
        assertThat(response.getBody().steps()).isEmpty();
        verify(inspections).inspect(account,"viewer-owner",recommendation);
        verifyNoMoreInteractions(inspections);
    }
    private void authenticate(String role) {
        SecurityContextHolder.getContext().setAuthentication(new UsernamePasswordAuthenticationToken(
                "viewer-owner", "unused", List.of(new SimpleGrantedAuthority("ROLE_"+role))));
    }
    @Test void viewerCannotResolveOrCloseAnExecution() {
        authenticate("META_ADS_VIEWER");
        var account = UUID.randomUUID(); var id = UUID.randomUUID();
        assertThatThrownBy(() -> controller.recover(account,id)).isInstanceOf(org.springframework.security.access.AccessDeniedException.class);
        assertThatThrownBy(() -> controller.close(account,id,null)).isInstanceOf(org.springframework.security.access.AccessDeniedException.class);
        verifyNoInteractions(recovery);
    }
    @Configuration @EnableMethodSecurity
    static class Config {
        @Bean AutomationExecutionInspectionService inspections() { return mock(AutomationExecutionInspectionService.class); }
        @Bean CurrentUserProvider users() { return mock(CurrentUserProvider.class); }
        @Bean CommandCenterResponseMapper mapper() { return mock(CommandCenterResponseMapper.class); }
        @Bean dev.aidropshipping.metaadsexchange.automation.application.AutomationExecutionRecoveryService recovery() { return mock(dev.aidropshipping.metaadsexchange.automation.application.AutomationExecutionRecoveryService.class); }
        @Bean AutomationExecutionInspectionController controller(AutomationExecutionInspectionService inspections, CurrentUserProvider users, CommandCenterResponseMapper mapper,
                dev.aidropshipping.metaadsexchange.automation.application.AutomationExecutionRecoveryService recovery) {
            return new AutomationExecutionInspectionController(inspections,users,mapper,recovery);
        }
    }
}
