package dev.aidropshipping.metaadsexchange.automation.web;

import org.junit.jupiter.api.Test;
import org.springframework.security.access.prepost.PreAuthorize;

import java.util.Arrays;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

class AutomationControllerSecurityTests {

    @Test
    void automationUtilityEndpointsRequireMetaAdsRoles() {
        var annotations = Arrays.stream(AutomationController.class.getDeclaredMethods())
                .filter(method -> method.getName().equals("capabilities") || method.getName().equals("evaluateRules"))
                .map(method -> method.getAnnotation(PreAuthorize.class))
                .toList();

        assertThat(annotations)
                .hasSize(2)
                .extracting(PreAuthorize::value)
                .containsExactlyInAnyOrder(
                        "hasAnyRole('META_ADS_ADMIN','META_ADS_BUYER','META_ADS_VIEWER','META_ADS_SYSTEM')",
                        "hasAnyRole('META_ADS_ADMIN','META_ADS_BUYER','META_ADS_VIEWER','META_ADS_SYSTEM')"
                );
    }

    @Test
    void policyWriteEndpointsRequireMetaAdsAdminRole() {
        var annotations = Arrays.stream(AutomationPolicyController.class.getDeclaredMethods())
                .filter(method -> List.of("create", "update", "enable", "disable", "delete")
                        .contains(method.getName()))
                .map(method -> method.getAnnotation(PreAuthorize.class))
                .toList();

        assertThat(annotations)
                .hasSize(5)
                .extracting(PreAuthorize::value)
                .containsOnly("hasRole('META_ADS_ADMIN')");
    }
}
