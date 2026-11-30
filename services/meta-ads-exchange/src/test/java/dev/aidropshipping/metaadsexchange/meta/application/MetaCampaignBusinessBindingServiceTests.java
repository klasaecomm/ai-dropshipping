package dev.aidropshipping.metaadsexchange.meta.application;

import org.junit.jupiter.api.Test;
import dev.aidropshipping.metaadsexchange.meta.persistence.*;
import java.time.Instant;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;

class MetaCampaignBusinessBindingServiceTests {
    private final MetaFullLaunchRequestRepository full = mock(MetaFullLaunchRequestRepository.class);
    private final MetaCampaignLaunchRequestRepository legacy = mock(MetaCampaignLaunchRequestRepository.class);
    private final MetaCampaignCopyLineage lineage = mock(MetaCampaignCopyLineage.class);
    private final MetaCampaignBusinessBindingService service = new MetaCampaignBusinessBindingService(full, legacy, lineage);
    private final UUID account = UUID.randomUUID();

    private MetaCampaignEntity campaign(String id, String adAccount) {
        return MetaCampaignEntity.create(adAccount,
                new MetaCampaignSummary(id,"Same product name","OUTCOME_SALES","PAUSED","PAUSED",null), Instant.now());
    }
    private MetaFullLaunchRequestEntity full(String product, String brand) {
        var request = MetaFullLaunchRequestEntity.create(MetaFullLaunchRequestEntity.MetaFullLaunchCreation.builder()
                .ownerUserId("owner").metaAccountId(account).productId(product).brandId(brand).build());
        request.markCreatedCampaign("c1");
        return request;
    }
    private MetaCampaignBusinessBinding binding() {
        return service.resolve(account,"owner","act_1",List.of(campaign("c1","act_1"))).get("c1");
    }
    @Test void copyOfCopyInheritsVerifiedSourceAndOnlyReturnsRequestedCampaign() {
        when(lineage.parents(account,"owner",Set.of("c1"))).thenReturn(java.util.Map.of("c1","copy-parent"));
        when(lineage.parents(account,"owner",Set.of("copy-parent"))).thenReturn(java.util.Map.of("copy-parent","original"));
        var source=full("p1","b1"); source.markCreatedCampaign("original");
        when(full.findAllByOwnerUserIdAndMetaAccountIdAndMetaCampaignIdIn("owner",account,Set.of("c1","copy-parent","original")))
                .thenReturn(List.of(source));
        var result=service.resolve(account,"owner","act_1",List.of(campaign("c1","act_1")));
        assertThat(result).containsOnlyKeys("c1");
        assertThat(result.get("c1")).isEqualTo(new MetaCampaignBusinessBinding(MetaCampaignBusinessBinding.Status.VERIFIED,"p1","b1"));
    }
    @Test void copiedAndSourceEvidenceDisagreementRemainsConflict() {
        when(lineage.parents(account,"owner",Set.of("c1"))).thenReturn(java.util.Map.of("c1","original"));
        var source=full("p1","b1");source.markCreatedCampaign("original");
        when(full.findAllByOwnerUserIdAndMetaAccountIdAndMetaCampaignIdIn("owner",account,Set.of("c1","original")))
                .thenReturn(List.of(source,full("p2","b1")));
        assertThat(binding().status()).isEqualTo(MetaCampaignBusinessBinding.Status.CONFLICT);
    }
    @Test void originWithoutSourceBusinessEvidenceRemainsUnmapped() {
        when(lineage.parents(account,"owner",Set.of("c1"))).thenReturn(java.util.Map.of("c1","original"));
        assertThat(binding()).isEqualTo(MetaCampaignBusinessBinding.unmapped());
    }
    @Test void corruptCycleCannotProduceVerifiedBinding() {
        when(lineage.parents(account,"owner",Set.of("c1"))).thenReturn(java.util.Map.of("c1","c2"));
        when(lineage.parents(account,"owner",Set.of("c2"))).thenReturn(java.util.Map.of("c2","c1"));
        when(full.findAllByOwnerUserIdAndMetaAccountIdAndMetaCampaignIdIn("owner",account,Set.of("c1","c2")))
                .thenReturn(List.of(full("p1","b1")));
        assertThat(binding().status()).isEqualTo(MetaCampaignBusinessBinding.Status.CONFLICT);
        verify(lineage,times(2)).parents(any(),any(),any());
    }
    @Test void overlyDeepAncestryDoesNotMasqueradeAsCompleteEvidence() {
        when(lineage.parents(eq(account),eq("owner"),any())).thenAnswer(call->{
            java.util.Collection<String> ids=call.getArgument(2);
            var result=new java.util.HashMap<String,String>();
            ids.forEach(id->result.put(id,id+"x"));return result;
        });
        when(full.findAllByOwnerUserIdAndMetaAccountIdAndMetaCampaignIdIn(eq("owner"),eq(account),any()))
                .thenReturn(List.of(full("p1","b1")));
        assertThat(binding()).isEqualTo(MetaCampaignBusinessBinding.unmapped());
        verify(lineage,times(64)).parents(any(),any(),any());
    }
    @Test void nameAndCachedMetadataAreNotEvidence() {
        var c = campaign("c1","act_1");
        c.attachLaunchMetadata(MetaCampaignLaunchRequestEntity.create(
                MetaCampaignLaunchRequestEntity.MetaCampaignLaunchCreation.builder().ownerUserId("other").productId("foreign").build()));
        assertThat(service.resolve(account,"owner","act_1",List.of(c)).get("c1"))
                .isEqualTo(MetaCampaignBusinessBinding.unmapped());
        verify(full).findAllByOwnerUserIdAndMetaAccountIdAndMetaCampaignIdIn("owner",account,Set.of("c1"));
        verify(legacy).findAllByOwnerUserIdAndMetaCampaignIdIn("owner",Set.of("c1"));
    }
    @Test void createdCampaignKeepsBindingBeforeRemainingLaunchStepsFinish() {
        when(full.findAllByOwnerUserIdAndMetaAccountIdAndMetaCampaignIdIn("owner",account,Set.of("c1")))
                .thenReturn(List.of(full(" product-1 ","brand-1")));
        assertThat(binding()).isEqualTo(new MetaCampaignBusinessBinding(MetaCampaignBusinessBinding.Status.VERIFIED,"product-1","brand-1"));
    }
    @Test void repeatedLaunchEvidenceDoesNotCreateConflicts() {
        when(full.findAllByOwnerUserIdAndMetaAccountIdAndMetaCampaignIdIn("owner",account,Set.of("c1")))
                .thenReturn(List.of(full("p1",null),full("p1","b1"),full("p1","b1")));
        assertThat(binding()).isEqualTo(new MetaCampaignBusinessBinding(MetaCampaignBusinessBinding.Status.VERIFIED,"p1","b1"));
    }
    @Test void differentProductsAreExplicitConflictWithoutArbitrarilyChoosingFirst() {
        when(full.findAllByOwnerUserIdAndMetaAccountIdAndMetaCampaignIdIn("owner",account,Set.of("c1")))
                .thenReturn(List.of(full("p1","b1"),full("p2","b1")));
        assertThat(binding()).isEqualTo(new MetaCampaignBusinessBinding(MetaCampaignBusinessBinding.Status.CONFLICT,null,null));
    }
    @Test void legacyAndFullLaunchDisagreementIsConflict() {
        when(full.findAllByOwnerUserIdAndMetaAccountIdAndMetaCampaignIdIn("owner",account,Set.of("c1")))
                .thenReturn(List.of(full("p1","b1")));
        var request = MetaCampaignLaunchRequestEntity.create(MetaCampaignLaunchRequestEntity.MetaCampaignLaunchCreation.builder()
                .ownerUserId("owner").productId("p1").brandId("b2").build());
        request.markCompleted("c1");
        when(legacy.findAllByOwnerUserIdAndMetaCampaignIdIn("owner",Set.of("c1"))).thenReturn(List.of(request));
        assertThat(binding().status()).isEqualTo(MetaCampaignBusinessBinding.Status.CONFLICT);
    }
    @Test void foreignAccountCampaignIsRejectedBeforeAnyLookup() {
        assertThatThrownBy(()->service.resolve(account,"owner","act_1",List.of(campaign("c1","act_foreign"))))
                .isInstanceOf(IllegalArgumentException.class);
        verifyNoInteractions(full,legacy,lineage);
    }
    @Test void emptyPageDoesNotRunUnboundedQueries() {
        assertThat(service.resolve(account,"owner","act_1",List.of())).isEmpty();
        verifyNoInteractions(full,legacy,lineage);
    }
}
