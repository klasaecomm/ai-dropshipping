package dev.aidropshipping.metaadsexchange.meta.application;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import dev.aidropshipping.metaadsexchange.automation.domain.CampaignPreset;
import dev.aidropshipping.metaadsexchange.meta.persistence.MetaAccountEntity;
import java.util.*;
import java.util.function.Supplier;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

class MetaCountryCopyServiceTests {
    final MetaGraphApiClient graph=mock(MetaGraphApiClient.class);
    final MetaTokenEncryptionService encryption=mock(MetaTokenEncryptionService.class);
    final MetaOperationJournal journal=mock(MetaOperationJournal.class);
    final ObjectMapper mapper=new ObjectMapper();
    final MetaCampaignCopyLineage lineage=mock(MetaCampaignCopyLineage.class);
    final MetaCountryCopyService service=new MetaCountryCopyService(graph,encryption,mapper,journal,lineage);
    final MetaAccountEntity account=MetaAccountEntity.create(MetaAccountEntity.MetaAccountCreation.builder()
            .ownerUserId("owner").name("test").metaAccountId("act_123").encryptedAccessToken("encrypted").build());
    final MetaAdsCommand command=new MetaAdsCommand("event","owner","key",account.getId(),MetaAdsCommandType.CLONE_WINNER_TO_COUNTRY,
            "test",CampaignPreset.SALES,null,null,null,null,List.of("DE","CZ"),"source");
    final Map<String,String> receipts=new LinkedHashMap<>();
    final Map<String,Map<String,Object>> updates=new LinkedHashMap<>();
    final List<String> readPaths=new ArrayList<>();
    int copies;
    String failure="";
    @BeforeEach void setup() {
        when(encryption.decrypt("encrypted")).thenReturn("test-token");
        when(journal.perform(any(),anyString(),anyString(),nullable(String.class),nullable(String.class),any(),any()))
                .thenAnswer(call->{String key=call.getArgument(1);String result=((Supplier<String>)call.getArgument(6)).get();receipts.put(key,result);return result;});
        when(graph.getWithLocalWait(eq(account),anyString(),anyString(),eq("test-token"),any())).thenAnswer(call->read(call.getArgument(2),call.getArgument(4)));
        when(graph.postWithLocalWait(eq(account),anyString(),anyString(),eq("test-token"),any())).thenAnswer(call->{
            String path=call.getArgument(2);
            if(path.equals("/source/copies")) {
                if(failure.equals("second-copy-timeout") && copies==1)throw new IllegalStateException("timeout test-token");
                copies++;return json(Map.of("copied_campaign_id","copy-"+copies));
            }
            if(failure.equals("update-timeout"))throw new IllegalStateException("update timeout");
            if(failure.equals("update-false"))return "{\"success\":false}";
            updates.put(path.substring(1),call.getArgument(4));return "{\"success\":true}";
        });
    }
    String json(Object value)throws Exception{return mapper.writeValueAsString(value);}
    String read(String path,Map<String,Object> query)throws Exception {
        readPaths.add(path);
        boolean copied=path.startsWith("/copy-");String campaign=copied?path.split("/")[1]:"source";
        if(copied)assertThat(receipts).containsValue(campaign);
        if(path.equals("/"+campaign)) {
            if(failure.equals("second-verify")&&campaign.equals("copy-2"))throw new IllegalStateException("read failed");
            return json(Map.of("id",campaign,"account_id","123","source_campaign_id",failure.equals("wrong-source")?"other":"source","status",failure.equals("active-copy")?"ACTIVE":"PAUSED"));
        }
        boolean sets=path.endsWith("/adsets"),second=query.containsKey("after");int n=second?2:1;
        if(copied && failure.equals("missing-child") && !sets && second)return "{\"data\":[]}";
        if(copied && failure.equals("empty-copy"))return "{\"data\":[]}";
        if(copied && failure.equals("malformed"))return "{\"data\":{}}";
        String object=copied?campaign+(sets?"-set-":"-ad-")+n:(sets?"set-":"ad-")+n;
        Map<String,Object> row=new LinkedHashMap<>();row.put("id",object);row.put("campaign_id",campaign);
        row.put("account_id",copied&&failure.equals("foreign-account")?"999":"123");row.put("status","PAUSED");
        if(sets) {
            Object target=Map.of("age_min",21,"geo_locations",Map.of("countries",List.of("PL"),"location_types",List.of("home")));
            if(copied && updates.containsKey(object) && !failure.equals("wrong-readback"))target=updates.get(object).get("targeting");
            row.put("targeting",target);
            if(copied)row.put("source_adset_id","set-"+n);
        } else {
            row.put("adset_id",copied?campaign+"-set-"+n:"set-"+n);
            if(copied)row.put("source_ad_id",failure.equals("wrong-ad-origin")?"other":"ad-"+n);
        }
        if(copied&&sets&&failure.equals("foreign-parent"))row.put("campaign_id","other");
        if(copied&&second&&failure.equals("duplicate-child"))row.put("id",campaign+(sets?"-set-":"-ad-")+1);
        Map<String,Object> response=new LinkedHashMap<>();response.put("data",List.of(row));
        if(!second)response.put("paging",Map.of("next","https://evil.invalid/never-fetch-me","cursors",Map.of("after","opaque-cursor")));
        if(failure.equals("missing-cursor")&&!second)response.put("paging",Map.of("next","https://evil.invalid/"));
        if(failure.equals("cycle")&&second)response.put("paging",Map.of("next","https://evil.invalid/","cursors",Map.of("after","opaque-cursor")));
        return json(response);
    }

    @Test void copiesEveryCountryAndEveryPageAndChecksFullSourceIdentity() {
        var result=service.copy(command,account,List.of("DE","CZ"));
        assertThat(result.status()).isEqualTo(MetaAdManagementResult.Status.COMPLETED);
        assertThat(result.targetId()).isEqualTo("copy-1,copy-2");assertThat(updates).hasSize(4);
        assertThat(updates.get("copy-1-set-2").get("targeting").toString()).contains("DE","age_min=21","location_types=[home]");
        assertThat(updates.get("copy-2-set-2").get("targeting").toString()).contains("CZ");
        assertThat(updates.values()).allSatisfy(p->assertThat(p).containsEntry("status","PAUSED"));
        assertThat(receipts).containsEntry("copy:DE","copy-1").containsEntry("copy:CZ","copy-2");
        verify(lineage).recordVerifiedCopy(command,"copy-1","source");
        verify(lineage).recordVerifiedCopy(command,"copy-2","source");
        assertThat(readPaths).noneMatch(p->p.contains("evil")||p.contains("http"));
    }
    List<MetaOperationJournal.Step> recordedSteps() {
        var now=java.time.Instant.now();
        return receipts.entrySet().stream().map(entry->{
            String[] key=entry.getKey().split(":");
            return new MetaOperationJournal.Step(UUID.randomUUID(),entry.getKey(),"copy".equals(key[0])?"CAMPAIGN_COPY":"ADSET_COUNTRY",
                    key[1],"COMPLETED",entry.getValue(),null,now,now);
        }).toList();
    }
    @Test void recoveryVerifiesRecordedCopiesWithOnlyProviderGets() {
        assertThat(service.copy(command,account,List.of("DE","CZ")).status()).isEqualTo(MetaAdManagementResult.Status.COMPLETED);
        clearInvocations(graph,journal,lineage);readPaths.clear();
        assertThat(service.verifyRecordedCopies(command,account,recordedSteps())).containsExactly("copy-1","copy-2");
        verify(graph,never()).postWithLocalWait(any(),any(),any(),any(),any());verifyNoInteractions(journal,lineage);
        assertThat(readPaths).contains("/copy-1/ads","/copy-2/adsets");
    }
    @org.junit.jupiter.params.ParameterizedTest
    @org.junit.jupiter.params.provider.ValueSource(strings={"missing-child","empty-copy","wrong-readback","foreign-account","foreign-parent","wrong-source","wrong-ad-origin","active-copy","duplicate-child","missing-cursor","cycle"})
    void recoveryCannotClaimChangedOrIncompleteCopiesAsCompleted(String fault) {
        assertThat(service.copy(command,account,List.of("DE","CZ")).status()).isEqualTo(MetaAdManagementResult.Status.COMPLETED);
        clearInvocations(graph,journal,lineage);failure=fault;
        assertThatThrownBy(()->service.verifyRecordedCopies(command,account,recordedSteps())).isInstanceOf(RuntimeException.class);
        verify(graph,never()).postWithLocalWait(any(),any(),any(),any(),any());verifyNoInteractions(journal,lineage);
    }
    @Test void recoveryCannotInventUnknownCopyIdsOrIgnoreExtraJournalSteps() {
        assertThat(service.copy(command,account,List.of("DE","CZ")).status()).isEqualTo(MetaAdManagementResult.Status.COMPLETED);
        var rows=new ArrayList<>(recordedSteps());var removed=rows.removeFirst();clearInvocations(graph,journal,lineage);
        assertThatThrownBy(()->service.verifyRecordedCopies(command,account,rows)).isInstanceOf(RuntimeException.class);
        rows.add(removed);rows.add(new MetaOperationJournal.Step(UUID.randomUUID(),"extra","AD_CREATE","PL","UNCERTAIN",null,null,java.time.Instant.now(),java.time.Instant.now()));
        assertThatThrownBy(()->service.verifyRecordedCopies(command,account,rows)).hasMessageContaining("dodatkowe");
        verify(graph,never()).postWithLocalWait(any(),any(),any(),any(),any());
    }
    @Test void failedOriginReceiptStopsFurtherWritesButKeepsKnownCopy() {
        doThrow(new IllegalStateException("origin receipt failed")).when(lineage).recordVerifiedCopy(command,"copy-1","source");
        var result=service.copy(command,account,List.of("DE","CZ"));
        assertThat(result.status()).isEqualTo(MetaAdManagementResult.Status.FAILED);
        assertThat(result.targetId()).isEqualTo("copy-1");
        assertThat(copies).isEqualTo(1);assertThat(updates).isEmpty();
    }
    @Test void missingSecondPageChildCannotBeClaimedAsCompleted(){failure="missing-child";var r=service.copy(command,account,List.of("DE"));assertThat(r.status()).isEqualTo(MetaAdManagementResult.Status.FAILED);assertThat(r.targetId()).isEqualTo("copy-1");assertThat(updates).isEmpty();}
    @Test void emptyCopiedHierarchyIsIncomplete(){failure="empty-copy";var r=service.copy(command,account,List.of("DE"));assertThat(r.status()).isEqualTo(MetaAdManagementResult.Status.FAILED);assertThat(r.targetId()).isEqualTo("copy-1");assertThat(updates).isEmpty();}
    @Test void malformedHierarchyIsNotAnEmptySuccess(){failure="malformed";assertThat(service.copy(command,account,List.of("DE")).status()).isEqualTo(MetaAdManagementResult.Status.FAILED);assertThat(updates).isEmpty();}
    @Test void foreignAccountIsRejectedBeforeRetarget(){failure="foreign-account";assertThat(service.copy(command,account,List.of("DE")).status()).isEqualTo(MetaAdManagementResult.Status.FAILED);assertThat(updates).isEmpty();}
    @Test void foreignParentIsRejectedBeforeRetarget(){failure="foreign-parent";assertThat(service.copy(command,account,List.of("DE")).status()).isEqualTo(MetaAdManagementResult.Status.FAILED);assertThat(updates).isEmpty();}
    @Test void sourceProvenanceIsRequired(){failure="wrong-source";assertThat(service.copy(command,account,List.of("DE")).status()).isEqualTo(MetaAdManagementResult.Status.FAILED);assertThat(updates).isEmpty();verifyNoInteractions(lineage);}
    @Test void wrongAdOriginIsRejected(){failure="wrong-ad-origin";assertThat(service.copy(command,account,List.of("DE")).status()).isEqualTo(MetaAdManagementResult.Status.FAILED);assertThat(updates).isEmpty();}
    @Test void activeCopyIsNotRetargetedOrClaimedAsPaused(){failure="active-copy";assertThat(service.copy(command,account,List.of("DE")).status()).isEqualTo(MetaAdManagementResult.Status.FAILED);assertThat(updates).isEmpty();}
    @Test void duplicateChildrenAreRejected(){failure="duplicate-child";assertThat(service.copy(command,account,List.of("DE")).status()).isEqualTo(MetaAdManagementResult.Status.FAILED);assertThat(updates).isEmpty();}
    @Test void missingPaginationCursorDoesNotCopyATruncatedSource(){failure="missing-cursor";assertThat(service.copy(command,account,List.of("DE")).status()).isEqualTo(MetaAdManagementResult.Status.FAILED);assertThat(copies).isZero();}
    @Test void cyclicPaginationStopsBeforeCopy(){failure="cycle";assertThat(service.copy(command,account,List.of("DE")).status()).isEqualTo(MetaAdManagementResult.Status.FAILED);assertThat(copies).isZero();}
    @Test void unsuccessfulUpdateResponseDoesNotBecomeCompleted(){failure="update-false";var r=service.copy(command,account,List.of("DE"));assertThat(r.status()).isEqualTo(MetaAdManagementResult.Status.FAILED);assertThat(r.targetId()).isEqualTo("copy-1");}
    @Test void readbackMustConfirmRequestedCountry(){failure="wrong-readback";var r=service.copy(command,account,List.of("DE"));assertThat(r.status()).isEqualTo(MetaAdManagementResult.Status.FAILED);assertThat(r.targetId()).isEqualTo("copy-1");}
    @Test void firstReadFailureAfterSecondCopyKeepsBothIds(){failure="second-verify";var r=service.copy(command,account,List.of("DE","CZ"));assertThat(r.status()).isEqualTo(MetaAdManagementResult.Status.FAILED);assertThat(r.targetId()).isEqualTo("copy-1,copy-2");}
    @Test void uncertainSecondCreateKeepsFirstReceiptAndRedactsToken(){failure="second-copy-timeout";var r=service.copy(command,account,List.of("DE","CZ"));assertThat(r.status()).isEqualTo(MetaAdManagementResult.Status.FAILED);assertThat(r.targetId()).isEqualTo("copy-1");assertThat(r.message()).doesNotContain("test-token");}
    @Test void updateTimeoutKeepsCreatedCopy(){failure="update-timeout";var r=service.copy(command,account,List.of("DE"));assertThat(r.status()).isEqualTo(MetaAdManagementResult.Status.FAILED);assertThat(r.targetId()).isEqualTo("copy-1");assertThat(receipts).containsEntry("copy:DE","copy-1");}
}
