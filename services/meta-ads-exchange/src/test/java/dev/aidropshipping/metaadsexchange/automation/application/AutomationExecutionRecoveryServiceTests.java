package dev.aidropshipping.metaadsexchange.automation.application;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.test.util.ReflectionTestUtils;
import dev.aidropshipping.metaadsexchange.automation.domain.RuleAction;
import dev.aidropshipping.metaadsexchange.automation.persistence.*;
import dev.aidropshipping.metaadsexchange.meta.application.*;
import dev.aidropshipping.metaadsexchange.meta.persistence.*;
import java.time.*;
import java.util.*;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;
import static org.mockito.ArgumentMatchers.*;

class AutomationExecutionRecoveryServiceTests {
    final AutomationRecommendationRepository recommendations=mock(AutomationRecommendationRepository.class);
    final AutomationActionExecutionRepository executions=mock(AutomationActionExecutionRepository.class);
    final MetaAccountRepository accounts=mock(MetaAccountRepository.class);
    final MetaAccountCampaignManagementService provider=mock(MetaAccountCampaignManagementService.class);
    final MetaCountryCopyService copies=mock(MetaCountryCopyService.class);
    final MetaOperationJournal journal=mock(MetaOperationJournal.class);
    final ObjectMapper json=new ObjectMapper().findAndRegisterModules();
    final Instant now=Instant.parse("2026-09-10T15:00:00Z");
    final AutomationExecutionRecoveryService service=new AutomationExecutionRecoveryService(recommendations,executions,accounts,provider,copies,journal,json,Clock.fixed(now,ZoneOffset.UTC));
    MetaAccountEntity account;
    AutomationRecommendationEntity recommendation;
    AutomationActionExecutionEntity execution;

    @BeforeEach void setup() throws Exception {
        account=MetaAccountEntity.create(MetaAccountEntity.MetaAccountCreation.builder().ownerUserId("owner").name("Account").metaAccountId("123").encryptedAccessToken("local-fixture").build());
        recommendation=AutomationRecommendationEntity.create(AutomationRecommendationEntity.AutomationRecommendationCreation.builder()
                .ownerUserId("owner").metaAccountId(account.getId()).action(RuleAction.PAUSE_AD_SET).moduleName("Rules")
                .severity(AutomationSeverity.HIGH).reason("Fixture").metaCampaignId("campaign").metaAdsetId("set").build());
        recommendation.approve("owner");recommendation.markExecuting();
        execution=AutomationActionExecutionEntity.start(recommendation,"fixture-key","{}");
        execution.pinExecutionAccount(account.getMetaAccountId());
        ReflectionTestUtils.setField(execution,"updatedAt",now.minusSeconds(901));
        command(MetaAdsCommandType.PAUSE_ADSET);
        when(recommendations.findForApproval(recommendation.getId(),"owner",account.getId())).thenReturn(Optional.of(recommendation));
        when(executions.findFirstByRecommendationIdOrderByCreatedAtAsc(recommendation.getId())).thenReturn(Optional.of(execution));
        when(accounts.findForLaunchResolution(account.getId(),"owner")).thenReturn(Optional.of(account));
        when(provider.getAdSet(account.getId(),"owner","set")).thenReturn(set("PAUSED","5000"));
    }
    void command(MetaAdsCommandType type) throws Exception {
        execution.recordCommand(json.writeValueAsString(new MetaAdsCommand("event","owner","fixture-key",account.getId(),type,null,null,"set","ad",5500L,"creative",List.of("PL"),"campaign",5000L)));
    }
    MetaAdSetSummary set(String status,String budget) {return new MetaAdSetSummary("set","campaign","Fixture",status,status,budget,null,null,null);}
    AutomationExecutionRecoveryService.Result recover() { return service.recover(account.getId(),"owner",recommendation.getId(),null); }

    @Test void recoversPersistedClaimAfterLostOutcomeFromFreshReadWithoutRepeatingTheWrite() throws Exception {
        var result=recover();
        assertThat(result.status()).isEqualTo("COMPLETED");assertThat(result.evidence().observation().matched()).isTrue();
        assertThat(execution.getTargetId()).isEqualTo("set");assertThat(recommendation.getStatus()).isEqualTo(AutomationRecommendationStatus.COMPLETED);
        assertThat(execution.getRecoveryEvidenceJson()).contains("PAUSED").doesNotContain("local-fixture");
        recover();verify(provider,times(1)).getAdSet(account.getId(),"owner","set");verifyNoMoreInteractions(provider);
    }
    @Test void doesNotInterruptARecentClaim() {
        ReflectionTestUtils.setField(execution,"updatedAt",now.minusSeconds(10));
        assertThatThrownBy(this::recover).hasMessageContaining("15 minutach");verifyNoInteractions(provider);
    }
    @Test void mismatchedStateNeedsExplicitFreshAuditedClosure() throws Exception {
        when(provider.getAdSet(account.getId(),"owner","set")).thenReturn(set("ACTIVE","5000"));
        var report=recover();assertThat(report.status()).isEqualTo("UNCERTAIN");
        var close=new AutomationExecutionRecoveryService.Closure(report.evidence().fingerprint(),"Zostawiam aktualny stan reklamy.",true);
        var result=service.recover(account.getId(),"owner",recommendation.getId(),close);
        assertThat(result.status()).isEqualTo("FAILED");assertThat(result.evidence().closureReason()).isEqualTo(close.reason());
        assertThat(service.recover(account.getId(),"owner",recommendation.getId(),close)).isEqualTo(result);
        assertThatThrownBy(()->service.recover(account.getId(),"owner",recommendation.getId(),new AutomationExecutionRecoveryService.Closure(close.fingerprint(),"Inna decyzja operatora",true))).hasMessageContaining("inną decyzją");
        verify(provider,times(2)).getAdSet(account.getId(),"owner","set");verifyNoMoreInteractions(provider);
    }
    @Test void refusesClosureWhenObservedObjectChangesAfterReview() throws Exception {
        when(provider.getAdSet(account.getId(),"owner","set")).thenReturn(set("ACTIVE","5000"));var report=recover();
        when(provider.getAdSet(account.getId(),"owner","set")).thenReturn(set("ACTIVE","6000"));
        assertThatThrownBy(()->service.recover(account.getId(),"owner",recommendation.getId(),new AutomationExecutionRecoveryService.Closure(report.evidence().fingerprint(),"Akceptuję pokazany stan",true))).hasMessageContaining("zmienił się");
        assertThat(execution.getStatus()).isEqualTo(AutomationActionExecutionStatus.UNCERTAIN);
    }
    @org.junit.jupiter.params.ParameterizedTest
    @org.junit.jupiter.params.provider.EnumSource(value=MetaAdsCommandType.class,names={"SET_ADSET_DAILY_BUDGET","INCREASE_ADSET_DAILY_BUDGET","CUT_ADSET_DAILY_BUDGET"})
    void comparesAbsoluteRecordedBudgetWithoutApplyingMultiplierAgain(MetaAdsCommandType type) throws Exception {
        command(type);when(provider.getAdSet(account.getId(),"owner","set")).thenReturn(set("ACTIVE","5500"));
        assertThat(recover().status()).isEqualTo("COMPLETED");verifyNoMoreInteractions(copies,journal);
    }
    @Test void wrongAccountOrLegacyAccountPinCannotBeResolvedFromTheCurrentConfiguration() {
        execution.pinExecutionAccount("act_other");var result=recover();
        assertThat(result.evidence().observation().verified()).isFalse();assertThat(result.status()).isEqualTo("UNCERTAIN");verifyNoInteractions(provider);
    }
    @Test void providerFailureDoesNotProveThatTheOperationFailedOrAuthorizeClosure() throws Exception {
        when(provider.getAdSet(any(),any(),any())).thenThrow(new com.facebook.ads.sdk.APIException("fixture provider unavailable"));
        var report=recover();assertThat(report.status()).isEqualTo("UNCERTAIN");assertThat(report.evidence().observation().closureAllowed()).isFalse();
        assertThatThrownBy(()->service.recover(account.getId(),"owner",recommendation.getId(),new AutomationExecutionRecoveryService.Closure(report.evidence().fingerprint(),"Nie znam wyniku próby",true))).hasMessageContaining("nie pozwala");
    }
    @Test void anotherOwnerCannotObserveOrChangeExecution() {
        assertThatThrownBy(()->service.recover(account.getId(),"another-owner",recommendation.getId(),null)).isInstanceOf(MetaResourceNotFoundException.class);
        verifyNoInteractions(provider,accounts,executions);
    }
    @Test void copiesRequireTheDedicatedFullReadOnlyProof() throws Exception {
        command(MetaAdsCommandType.CLONE_WINNER_TO_COUNTRY);when(journal.list(any(),any(),any())).thenReturn(List.of());
        when(copies.verifyRecordedCopies(any(),any(),any())).thenThrow(new IllegalStateException("missing copy receipt"));
        assertThat(recover().status()).isEqualTo("UNCERTAIN");assertThat(service.evidence(execution).observation().closureAllowed()).isFalse();
        doReturn(List.of("copy-1")).when(copies).verifyRecordedCopies(any(),any(),any());
        assertThat(recover().status()).isEqualTo("COMPLETED");assertThat(execution.getTargetId()).isEqualTo("copy-1");
    }
}
