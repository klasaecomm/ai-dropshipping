package dev.aidropshipping.metaadsexchange.automation.persistence;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import lombok.AccessLevel;
import lombok.Getter;
import lombok.NoArgsConstructor;
import dev.aidropshipping.metaadsexchange.automation.domain.RuleThresholds;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.UUID;

@Entity
@Getter
@NoArgsConstructor(access = AccessLevel.PROTECTED)
@Table(name = "automation_policies")
public class AutomationPolicyEntity {

    @Id
    private UUID id;

    @Column(nullable = false)
    private String ownerUserId;

    @Column(nullable = false)
    private UUID metaAccountId;

    @Column(nullable = false)
    private String name;

    @Column(length = 1000)
    private String description;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false)
    private AutomationPolicyType policyType = AutomationPolicyType.CUSTOM;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false)
    private AutomationPolicyScope policyScope = AutomationPolicyScope.GLOBAL_ACCOUNT;

    @Column(length = 255)
    private String scopeValue;

    @Column(nullable = false)
    private boolean enabled;

    private BigDecimal maxCpa;
    private BigDecimal minRoas;
    private BigDecimal minContributionMargin;
    private BigDecimal minCtr;
    private BigDecimal maxRefundRate;
    private BigDecimal maxChargebackRate;
    private BigDecimal dailySpendLimit;
    private BigDecimal emergencyStopLoss;
    private BigDecimal scaleRoas;
    private BigDecimal fatigueCtrDropRate;
    @Column(name = "max_support_tickets_per_100_orders")
    private BigDecimal maxSupportTicketsPer100Orders;
    private Long maxDeliveryComplaints;
    private Integer maxCashConversionCycleDays;
    private Long minPurchasesForScaling;

    @Column(nullable = false)
    private Instant createdAt;

    @Column(nullable = false)
    private Instant updatedAt;

    private Instant deletedAt;

    public static AutomationPolicyEntity create(AutomationPolicyCreation creation) {
        Instant now = Instant.now();
        AutomationPolicyEntity policy = new AutomationPolicyEntity();
        policy.id = UUID.randomUUID();
        policy.ownerUserId = creation.ownerUserId();
        policy.metaAccountId = creation.metaAccountId();
        policy.name = creation.name();
        policy.description = creation.description();
        policy.policyType = creation.policyType() != null ? creation.policyType() : AutomationPolicyType.CUSTOM;
        policy.policyScope = creation.policyScope() != null ? creation.policyScope() : AutomationPolicyScope.GLOBAL_ACCOUNT;
        policy.scopeValue = normalizeScopeValue(policy.policyScope, creation.scopeValue());
        policy.enabled = creation.enabled();
        policy.applyThresholds(creation.thresholds());
        policy.createdAt = now;
        policy.updatedAt = now;
        return policy;
    }

    public void update(AutomationPolicyUpdate update) {
        if (update.name() != null) {
            name = update.name();
        }
        if (update.descriptionProvided()) {
            description = update.description();
        }
        if (update.policyType() != null) {
            policyType = update.policyType();
        }
        if (update.policyScope() != null) {
            policyScope = update.policyScope();
            scopeValue = normalizeScopeValue(policyScope, update.scopeValue());
        } else if (update.scopeValueProvided()) {
            scopeValue = normalizeScopeValue(policyScope, update.scopeValue());
        }
        applyThresholds(update.thresholds());
        touch();
    }

    public void enable() {
        enabled = true;
        touch();
    }

    public void disable() {
        enabled = false;
        touch();
    }

    public void softDelete() {
        enabled = false;
        deletedAt = Instant.now();
        updatedAt = deletedAt;
    }

    public RuleThresholds toThresholds() {
        RuleThresholds defaults = RuleThresholds.defaults();
        return new RuleThresholds(
                value(maxCpa, defaults.maxCpa()),
                value(minRoas, defaults.minRoas()),
                value(minContributionMargin, defaults.minContributionMargin()),
                value(minCtr, defaults.minCtr()),
                value(maxRefundRate, defaults.maxRefundRate()),
                value(maxChargebackRate, defaults.maxChargebackRate()),
                value(dailySpendLimit, defaults.dailySpendLimit()),
                value(emergencyStopLoss, defaults.emergencyStopLoss()),
                value(scaleRoas, defaults.scaleRoas()),
                value(fatigueCtrDropRate, defaults.fatigueCtrDropRate()),
                value(maxSupportTicketsPer100Orders, defaults.maxSupportTicketsPer100Orders()),
                maxDeliveryComplaints != null ? maxDeliveryComplaints : defaults.maxDeliveryComplaints(),
                maxCashConversionCycleDays != null ? maxCashConversionCycleDays : defaults.maxCashConversionCycleDays(),
                minPurchasesForScaling != null ? minPurchasesForScaling : defaults.minPurchasesForScaling()
        );
    }

    private static BigDecimal value(BigDecimal configured, BigDecimal fallback) {
        return configured != null ? configured : fallback;
    }

    public boolean matchesScope(AutomationPolicyScope scope, String value) {
        AutomationPolicyScope effectiveScope = scope != null ? scope : AutomationPolicyScope.GLOBAL_ACCOUNT;
        if (policyScope != effectiveScope) {
            return false;
        }
        if (policyScope == AutomationPolicyScope.GLOBAL_ACCOUNT) {
            return true;
        }
        String configuredValue = normalizeScopeValue(policyScope, scopeValue);
        String requestedValue = normalizeScopeValue(policyScope, value);
        return configuredValue != null && configuredValue.equals(requestedValue);
    }

    private static String normalizeScopeValue(AutomationPolicyScope scope, String value) {
        if (scope == null || scope == AutomationPolicyScope.GLOBAL_ACCOUNT) {
            return null;
        }
        if (value == null || value.isBlank()) {
            return null;
        }
        String normalized = value.trim();
        if (scope == AutomationPolicyScope.CAMPAIGN_TYPE) {
            return normalized.toUpperCase(java.util.Locale.ROOT);
        }
        return normalized;
    }

    private void applyThresholds(RuleThresholds thresholds) {
        if (thresholds == null) {
            return;
        }
        maxCpa = thresholds.maxCpa();
        minRoas = thresholds.minRoas();
        minContributionMargin = thresholds.minContributionMargin();
        minCtr = thresholds.minCtr();
        maxRefundRate = thresholds.maxRefundRate();
        maxChargebackRate = thresholds.maxChargebackRate();
        dailySpendLimit = thresholds.dailySpendLimit();
        emergencyStopLoss = thresholds.emergencyStopLoss();
        scaleRoas = thresholds.scaleRoas();
        fatigueCtrDropRate = thresholds.fatigueCtrDropRate();
        maxSupportTicketsPer100Orders = thresholds.maxSupportTicketsPer100Orders();
        maxDeliveryComplaints = thresholds.maxDeliveryComplaints();
        maxCashConversionCycleDays = thresholds.maxCashConversionCycleDays();
        minPurchasesForScaling = thresholds.minPurchasesForScaling();
    }

    private void touch() {
        updatedAt = Instant.now();
    }

    public record AutomationPolicyCreation(
            String ownerUserId,
            UUID metaAccountId,
            String name,
            String description,
            AutomationPolicyType policyType,
            AutomationPolicyScope policyScope,
            String scopeValue,
            boolean enabled,
            RuleThresholds thresholds
    ) {
    }

    public record AutomationPolicyUpdate(
            String name,
            boolean descriptionProvided,
            String description,
            AutomationPolicyType policyType,
            AutomationPolicyScope policyScope,
            boolean scopeValueProvided,
            String scopeValue,
            RuleThresholds thresholds
    ) {
    }
}
