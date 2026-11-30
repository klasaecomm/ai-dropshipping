package dev.aidropshipping.metaadsexchange.automation.application;

import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import dev.aidropshipping.metaadsexchange.automation.domain.RuleThresholds;
import dev.aidropshipping.metaadsexchange.automation.persistence.AutomationPolicyEntity;
import dev.aidropshipping.metaadsexchange.automation.persistence.AutomationPolicyRepository;
import dev.aidropshipping.metaadsexchange.automation.persistence.AutomationPolicyScope;
import dev.aidropshipping.metaadsexchange.automation.persistence.AutomationPolicyType;
import dev.aidropshipping.metaadsexchange.meta.application.MetaAccountService;
import dev.aidropshipping.metaadsexchange.meta.application.MetaResourceNotFoundException;
import dev.aidropshipping.metaadsexchange.meta.domain.MetaCampaignType;
import dev.aidropshipping.metaadsexchange.web.dto.AutomationPolicyRequest;

import java.math.BigDecimal;
import java.util.List;
import java.util.UUID;

@Service
@RequiredArgsConstructor
public class AutomationPolicyService {

    private final MetaAccountService accountService;
    private final AutomationPolicyRepository repository;

    @Transactional(readOnly = true)
    public List<AutomationPolicyEntity> list(UUID accountId, String ownerUserId) {
        accountService.get(accountId, ownerUserId);
        return repository.findAllByOwnerUserIdAndMetaAccountIdAndDeletedAtIsNullOrderByEnabledDescUpdatedAtDesc(
                ownerUserId,
                accountId
        );
    }

    @Transactional(readOnly = true)
    public AutomationPolicyEntity get(UUID accountId, String ownerUserId, UUID policyId) {
        accountService.get(accountId, ownerUserId);
        return getPolicy(accountId, ownerUserId, policyId);
    }

    @Transactional
    public AutomationPolicyEntity create(UUID accountId, String ownerUserId, AutomationPolicyRequest request) {
        if (request == null) {
            throw new IllegalArgumentException("automation policy request is required");
        }
        accountService.get(accountId, ownerUserId);
        AutomationPolicyEntity policy = AutomationPolicyEntity.create(new AutomationPolicyEntity.AutomationPolicyCreation(
                ownerUserId,
                accountId,
                requireText(request.name(), "name"),
                trimToNull(request.description()),
                value(request.policyType(), AutomationPolicyType.CUSTOM),
                scope(request.policyScope()),
                scopeValue(scope(request.policyScope()), request.scopeValue()),
                Boolean.TRUE.equals(request.enabled()),
                thresholds(request)
        ));
        if (policy.isEnabled()) {
            disableOtherPolicies(accountId, ownerUserId, policy.getPolicyScope(), policy.getScopeValue(), null);
        }
        return repository.save(policy);
    }

    @Transactional
    public AutomationPolicyEntity update(UUID accountId, String ownerUserId, UUID policyId, AutomationPolicyRequest request) {
        if (request == null) {
            throw new IllegalArgumentException("automation policy request is required");
        }
        accountService.get(accountId, ownerUserId);
        AutomationPolicyEntity policy = getPolicy(accountId, ownerUserId, policyId);
        policy.update(new AutomationPolicyEntity.AutomationPolicyUpdate(
                request.name() != null ? requireText(request.name(), "name") : null,
                request.description() != null,
                trimToNull(request.description()),
                request.policyType(),
                request.policyScope(),
                request.scopeValue() != null || request.policyScope() != null,
                request.policyScope() != null
                        ? scopeValue(scope(request.policyScope()), request.scopeValue())
                        : request.scopeValue() != null
                                ? scopeValue(policy.getPolicyScope(), request.scopeValue())
                                : null,
                mergeThresholds(policy.toThresholds(), request)
        ));
        if (request.enabled() != null) {
            if (request.enabled()) {
                disableOtherPolicies(accountId, ownerUserId, policy.getPolicyScope(), policy.getScopeValue(), policyId);
                policy.enable();
            } else {
                policy.disable();
            }
        }
        return repository.save(policy);
    }

    @Transactional
    public AutomationPolicyEntity enable(UUID accountId, String ownerUserId, UUID policyId) {
        accountService.get(accountId, ownerUserId);
        AutomationPolicyEntity policy = getPolicy(accountId, ownerUserId, policyId);
        disableOtherPolicies(accountId, ownerUserId, policy.getPolicyScope(), policy.getScopeValue(), policyId);
        policy.enable();
        return repository.save(policy);
    }

    @Transactional
    public AutomationPolicyEntity disable(UUID accountId, String ownerUserId, UUID policyId) {
        accountService.get(accountId, ownerUserId);
        AutomationPolicyEntity policy = getPolicy(accountId, ownerUserId, policyId);
        policy.disable();
        return repository.save(policy);
    }

    @Transactional
    public void delete(UUID accountId, String ownerUserId, UUID policyId) {
        accountService.get(accountId, ownerUserId);
        AutomationPolicyEntity policy = getPolicy(accountId, ownerUserId, policyId);
        policy.softDelete();
        repository.save(policy);
    }

    private AutomationPolicyEntity getPolicy(UUID accountId, String ownerUserId, UUID policyId) {
        return repository.findByIdAndOwnerUserIdAndMetaAccountIdAndDeletedAtIsNull(policyId, ownerUserId, accountId)
                .orElseThrow(() -> new MetaResourceNotFoundException("Automation policy not found: " + policyId));
    }

    private void disableOtherPolicies(
            UUID accountId,
            String ownerUserId,
            AutomationPolicyScope scope,
            String scopeValue,
            UUID exceptPolicyId
    ) {
        repository.findAllByOwnerUserIdAndMetaAccountIdAndEnabledTrueAndDeletedAtIsNullOrderByUpdatedAtDesc(ownerUserId, accountId)
                .stream()
                .filter(policy -> policy.matchesScope(scope, scopeValue))
                .filter(policy -> exceptPolicyId == null || !policy.getId().equals(exceptPolicyId))
                .forEach(AutomationPolicyEntity::disable);
    }

    private static RuleThresholds thresholds(AutomationPolicyRequest request) {
        if (request == null || allThresholdsMissing(request)) {
            return null;
        }
        return new RuleThresholds(
                request.maxCpa(),
                request.minRoas(),
                request.minContributionMargin(),
                request.minCtr(),
                request.maxRefundRate(),
                request.maxChargebackRate(),
                request.dailySpendLimit(),
                request.emergencyStopLoss(),
                request.scaleRoas(),
                request.fatigueCtrDropRate(),
                request.maxSupportTicketsPer100Orders(),
                request.maxDeliveryComplaints(),
                request.maxCashConversionCycleDays(),
                request.minPurchasesForScaling()
        );
    }

    private static RuleThresholds mergeThresholds(RuleThresholds current, AutomationPolicyRequest request) {
        if (request == null || allThresholdsMissing(request)) {
            return null;
        }
        return new RuleThresholds(
                value(request.maxCpa(), current.maxCpa()),
                value(request.minRoas(), current.minRoas()),
                value(request.minContributionMargin(), current.minContributionMargin()),
                value(request.minCtr(), current.minCtr()),
                value(request.maxRefundRate(), current.maxRefundRate()),
                value(request.maxChargebackRate(), current.maxChargebackRate()),
                value(request.dailySpendLimit(), current.dailySpendLimit()),
                value(request.emergencyStopLoss(), current.emergencyStopLoss()),
                value(request.scaleRoas(), current.scaleRoas()),
                value(request.fatigueCtrDropRate(), current.fatigueCtrDropRate()),
                value(request.maxSupportTicketsPer100Orders(), current.maxSupportTicketsPer100Orders()),
                value(request.maxDeliveryComplaints(), current.maxDeliveryComplaints()),
                value(request.maxCashConversionCycleDays(), current.maxCashConversionCycleDays()),
                value(request.minPurchasesForScaling(), current.minPurchasesForScaling())
        );
    }

    private static boolean allThresholdsMissing(AutomationPolicyRequest request) {
        return isNull(
                request.maxCpa(),
                request.minRoas(),
                request.minContributionMargin(),
                request.minCtr(),
                request.maxRefundRate(),
                request.maxChargebackRate(),
                request.dailySpendLimit(),
                request.emergencyStopLoss(),
                request.scaleRoas(),
                request.fatigueCtrDropRate(),
                request.maxSupportTicketsPer100Orders(),
                request.maxDeliveryComplaints(),
                request.maxCashConversionCycleDays(),
                request.minPurchasesForScaling()
        );
    }

    private static boolean isNull(Object... values) {
        for (Object value : values) {
            if (value != null) {
                return false;
            }
        }
        return true;
    }

    private static String requireText(String value, String fieldName) {
        if (value == null || value.isBlank()) {
            throw new IllegalArgumentException(fieldName + " is required");
        }
        return value.trim();
    }

    private static String trimToNull(String value) {
        if (value == null || value.isBlank()) {
            return null;
        }
        return value.trim();
    }

    private static AutomationPolicyType value(AutomationPolicyType value, AutomationPolicyType fallback) {
        return value != null ? value : fallback;
    }

    private static AutomationPolicyScope scope(AutomationPolicyScope value) {
        return value != null ? value : AutomationPolicyScope.GLOBAL_ACCOUNT;
    }

    private static String scopeValue(AutomationPolicyScope scope, String value) {
        if (scope == AutomationPolicyScope.GLOBAL_ACCOUNT) {
            return null;
        }
        String normalized = requireText(value, "scopeValue");
        if (scope == AutomationPolicyScope.CAMPAIGN_TYPE) {
            try {
                return MetaCampaignType.valueOf(normalized.toUpperCase(java.util.Locale.ROOT)).name();
            } catch (IllegalArgumentException exception) {
                throw new IllegalArgumentException("scopeValue must be one of TEST, SCALING, RETARGETING or DPA for CAMPAIGN_TYPE scope");
            }
        }
        return normalized;
    }

    private static BigDecimal value(BigDecimal value, BigDecimal fallback) {
        return value != null ? value : fallback;
    }

    private static Long value(Long value, Long fallback) {
        return value != null ? value : fallback;
    }

    private static Integer value(Integer value, Integer fallback) {
        return value != null ? value : fallback;
    }
}
