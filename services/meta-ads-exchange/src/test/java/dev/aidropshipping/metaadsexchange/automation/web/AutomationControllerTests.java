package dev.aidropshipping.metaadsexchange.automation.web;

import org.junit.jupiter.api.Test;
import dev.aidropshipping.metaadsexchange.automation.application.AutomationCapabilityService;
import dev.aidropshipping.metaadsexchange.automation.application.PerformanceRuleEngine;

import static org.assertj.core.api.Assertions.assertThatThrownBy;

class AutomationControllerTests {

    private final AutomationController controller = new AutomationController(
            new AutomationCapabilityService(),
            new PerformanceRuleEngine()
    );

    @Test
    void evaluateRulesRejectsMissingRequestWithClearError() {
        assertThatThrownBy(() -> controller.evaluateRules(null))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("request is required");
    }
}
