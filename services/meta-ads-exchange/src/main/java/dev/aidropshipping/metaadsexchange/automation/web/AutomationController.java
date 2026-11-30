package dev.aidropshipping.metaadsexchange.automation.web;

import lombok.RequiredArgsConstructor;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import dev.aidropshipping.metaadsexchange.automation.application.AutomationCapabilityService;
import dev.aidropshipping.metaadsexchange.automation.application.PerformanceRuleEngine;
import dev.aidropshipping.metaadsexchange.automation.domain.ModuleCapability;
import dev.aidropshipping.metaadsexchange.automation.domain.RuleRecommendation;
import dev.aidropshipping.metaadsexchange.web.dto.RuleEvaluationRequest;

import java.util.List;

@RestController
@RequiredArgsConstructor
@RequestMapping("/api/automation")
class AutomationController {

    private final AutomationCapabilityService capabilityService;
    private final PerformanceRuleEngine ruleEngine;

    @GetMapping("/capabilities")
    @PreAuthorize("hasAnyRole('META_ADS_ADMIN','META_ADS_BUYER','META_ADS_VIEWER','META_ADS_SYSTEM')")
    List<ModuleCapability> capabilities() {
        return capabilityService.listCapabilities();
    }

    @PostMapping("/rules/evaluate")
    @PreAuthorize("hasAnyRole('META_ADS_ADMIN','META_ADS_BUYER','META_ADS_VIEWER','META_ADS_SYSTEM')")
    List<RuleRecommendation> evaluateRules(@RequestBody RuleEvaluationRequest request) {
        if (request == null) {
            throw new IllegalArgumentException("request is required");
        }
        return ruleEngine.evaluate(request.snapshot(), request.thresholds());
    }
}
