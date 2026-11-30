package dev.aidropshipping.metaadsexchange.automation.application;

import org.junit.jupiter.api.Test;
import dev.aidropshipping.metaadsexchange.automation.persistence.AutomationPolicyEntity;
import dev.aidropshipping.metaadsexchange.automation.persistence.AutomationPolicyRepository;
import dev.aidropshipping.metaadsexchange.automation.persistence.AutomationPolicyScope;
import dev.aidropshipping.metaadsexchange.automation.persistence.AutomationPolicyType;
import dev.aidropshipping.metaadsexchange.meta.application.MetaAccountService;
import dev.aidropshipping.metaadsexchange.web.dto.AutomationPolicyRequest;

import java.math.BigDecimal;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class AutomationPolicyServiceTests {

    private static final UUID ACCOUNT_ID = UUID.fromString("27412a67-648b-4aaa-b12d-53d5a195810d");
    private static final String OWNER_USER_ID = "user-1";

    private final MetaAccountService accountService = mock(MetaAccountService.class);
    private final AutomationPolicyRepository repository = mock(AutomationPolicyRepository.class);
    private final AutomationPolicyService service = new AutomationPolicyService(accountService, repository);

    @Test
    void createsEnabledPolicyAndDisablesExistingPolicyForSameAccount() {
        AutomationPolicyEntity previous = policy("Previous", true);
        when(repository.findAllByOwnerUserIdAndMetaAccountIdAndEnabledTrueAndDeletedAtIsNullOrderByUpdatedAtDesc(
                OWNER_USER_ID,
                ACCOUNT_ID
        )).thenReturn(List.of(previous));
        when(repository.save(any(AutomationPolicyEntity.class))).thenAnswer(invocation -> invocation.getArgument(0));

        AutomationPolicyEntity created = service.create(
                ACCOUNT_ID,
                OWNER_USER_ID,
                new AutomationPolicyRequest(
                        "Safe test",
                        "Dev policy",
                        AutomationPolicyType.SAFE_TEST,
                        AutomationPolicyScope.GLOBAL_ACCOUNT,
                        null,
                        true,
                        BigDecimal.valueOf(50),
                        BigDecimal.valueOf(1.8),
                        null,
                        null,
                        null,
                        null,
                        BigDecimal.valueOf(100),
                        null,
                        BigDecimal.valueOf(2.4),
                        null,
                        null,
                        null,
                        null,
                        5L
                )
        );

        assertThat(previous.isEnabled()).isFalse();
        assertThat(created.isEnabled()).isTrue();
        assertThat(created.getPolicyType()).isEqualTo(AutomationPolicyType.SAFE_TEST);
        assertThat(created.toThresholds().maxCpa()).isEqualByComparingTo("50");
        assertThat(created.toThresholds().minRoas()).isEqualByComparingTo("1.8");
        assertThat(created.toThresholds().scaleRoas()).isEqualByComparingTo("2.4");
        assertThat(created.toThresholds().minPurchasesForScaling()).isEqualTo(5L);
        verify(accountService).get(ACCOUNT_ID, OWNER_USER_ID);
        verify(repository).save(created);
    }

    @Test
    void enableTurnsOffOtherPoliciesAndKeepsOnlyTargetActive() {
        AutomationPolicyEntity first = policy("First", true);
        AutomationPolicyEntity target = policy("Target", false);
        when(repository.findByIdAndOwnerUserIdAndMetaAccountIdAndDeletedAtIsNull(
                target.getId(),
                OWNER_USER_ID,
                ACCOUNT_ID
        )).thenReturn(Optional.of(target));
        when(repository.findAllByOwnerUserIdAndMetaAccountIdAndEnabledTrueAndDeletedAtIsNullOrderByUpdatedAtDesc(
                OWNER_USER_ID,
                ACCOUNT_ID
        )).thenReturn(List.of(first));
        when(repository.save(any(AutomationPolicyEntity.class))).thenAnswer(invocation -> invocation.getArgument(0));

        AutomationPolicyEntity enabled = service.enable(ACCOUNT_ID, OWNER_USER_ID, target.getId());

        assertThat(first.isEnabled()).isFalse();
        assertThat(enabled.isEnabled()).isTrue();
    }

    @Test
    void enablingPolicyDisablesOnlyOtherPolicyWithSameScope() {
        AutomationPolicyEntity global = policy("Global", true);
        AutomationPolicyEntity product = policy("Product", true, AutomationPolicyScope.PRODUCT, "product-1");
        AutomationPolicyEntity target = policy("Target", false, AutomationPolicyScope.PRODUCT, "product-1");
        when(repository.findByIdAndOwnerUserIdAndMetaAccountIdAndDeletedAtIsNull(
                target.getId(),
                OWNER_USER_ID,
                ACCOUNT_ID
        )).thenReturn(Optional.of(target));
        when(repository.findAllByOwnerUserIdAndMetaAccountIdAndEnabledTrueAndDeletedAtIsNullOrderByUpdatedAtDesc(
                OWNER_USER_ID,
                ACCOUNT_ID
        )).thenReturn(List.of(global, product));
        when(repository.save(any(AutomationPolicyEntity.class))).thenAnswer(invocation -> invocation.getArgument(0));

        AutomationPolicyEntity enabled = service.enable(ACCOUNT_ID, OWNER_USER_ID, target.getId());

        assertThat(global.isEnabled()).isTrue();
        assertThat(product.isEnabled()).isFalse();
        assertThat(enabled.isEnabled()).isTrue();
    }

    @Test
    void createRejectsScopedPolicyWithoutScopeValue() {
        assertThatThrownBy(() -> service.create(
                ACCOUNT_ID,
                OWNER_USER_ID,
                new AutomationPolicyRequest(
                        "Product policy",
                        null,
                        AutomationPolicyType.CUSTOM,
                        AutomationPolicyScope.PRODUCT,
                        null,
                        true,
                        null,
                        null,
                        null,
                        null,
                        null,
                        null,
                        null,
                        null,
                        null,
                        null,
                        null,
                        null,
                        null,
                        null
                )
        ))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("scopeValue is required");
    }

    @Test
    void createNormalizesCampaignTypeScopeValue() {
        when(repository.save(any(AutomationPolicyEntity.class))).thenAnswer(invocation -> invocation.getArgument(0));

        AutomationPolicyEntity created = service.create(
                ACCOUNT_ID,
                OWNER_USER_ID,
                new AutomationPolicyRequest(
                        "Testing policy",
                        null,
                        AutomationPolicyType.CUSTOM,
                        AutomationPolicyScope.CAMPAIGN_TYPE,
                        " test ",
                        false,
                        null,
                        null,
                        null,
                        null,
                        null,
                        null,
                        null,
                        null,
                        null,
                        null,
                        null,
                        null,
                        null,
                        null
                )
        );

        assertThat(created.getScopeValue()).isEqualTo("TEST");
    }

    @Test
    void partialUpdateKeepsExistingThresholdsThatAreNotInRequest() {
        AutomationPolicyEntity target = AutomationPolicyEntity.create(new AutomationPolicyEntity.AutomationPolicyCreation(
                OWNER_USER_ID,
                ACCOUNT_ID,
                "Target",
                null,
                AutomationPolicyType.CUSTOM,
                AutomationPolicyScope.GLOBAL_ACCOUNT,
                null,
                true,
                new dev.aidropshipping.metaadsexchange.automation.domain.RuleThresholds(
                        BigDecimal.valueOf(120),
                        BigDecimal.valueOf(1.6),
                        null,
                        null,
                        null,
                        null,
                        null,
                        null,
                        BigDecimal.valueOf(2.6),
                        null,
                        null,
                        null,
                        null,
                        7L
                )
        ));
        when(repository.findByIdAndOwnerUserIdAndMetaAccountIdAndDeletedAtIsNull(
                target.getId(),
                OWNER_USER_ID,
                ACCOUNT_ID
        )).thenReturn(Optional.of(target));
        when(repository.save(any(AutomationPolicyEntity.class))).thenAnswer(invocation -> invocation.getArgument(0));

        AutomationPolicyEntity updated = service.update(
                ACCOUNT_ID,
                OWNER_USER_ID,
                target.getId(),
                new AutomationPolicyRequest(
                        null,
                        null,
                        null,
                        null,
                        null,
                        null,
                        null,
                        BigDecimal.valueOf(2.1),
                        null,
                        null,
                        null,
                        null,
                        null,
                        null,
                        null,
                        null,
                        null,
                        null,
                        null,
                        null
                )
        );

        assertThat(updated.toThresholds().maxCpa()).isEqualByComparingTo("120");
        assertThat(updated.toThresholds().minRoas()).isEqualByComparingTo("2.1");
        assertThat(updated.toThresholds().scaleRoas()).isEqualByComparingTo("2.6");
        assertThat(updated.toThresholds().minPurchasesForScaling()).isEqualTo(7L);
    }

    @Test
    void softDeleteDisablesPolicyAndRemovesItFromActiveUse() {
        AutomationPolicyEntity target = policy("Target", true);
        when(repository.findByIdAndOwnerUserIdAndMetaAccountIdAndDeletedAtIsNull(
                target.getId(),
                OWNER_USER_ID,
                ACCOUNT_ID
        )).thenReturn(Optional.of(target));

        service.delete(ACCOUNT_ID, OWNER_USER_ID, target.getId());

        assertThat(target.isEnabled()).isFalse();
        assertThat(target.getDeletedAt()).isNotNull();
        verify(repository).save(target);
    }

    private static AutomationPolicyEntity policy(String name, boolean enabled) {
        return policy(name, enabled, AutomationPolicyScope.GLOBAL_ACCOUNT, null);
    }

    private static AutomationPolicyEntity policy(
            String name,
            boolean enabled,
            AutomationPolicyScope scope,
            String scopeValue
    ) {
        return AutomationPolicyEntity.create(new AutomationPolicyEntity.AutomationPolicyCreation(
                OWNER_USER_ID,
                ACCOUNT_ID,
                name,
                null,
                AutomationPolicyType.CUSTOM,
                scope,
                scopeValue,
                enabled,
                null
        ));
    }
}
