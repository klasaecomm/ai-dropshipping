package dev.aidropshipping.metaadsexchange.automation.web;

import org.junit.jupiter.api.Test;
import org.springframework.security.access.prepost.PreAuthorize;
import dev.aidropshipping.metaadsexchange.automation.application.*;
import dev.aidropshipping.metaadsexchange.automation.domain.QualityEvidence;
import dev.aidropshipping.metaadsexchange.security.*;
import dev.aidropshipping.metaadsexchange.web.dto.MarketingQualitySnapshotRequest;
import java.time.*;
import java.math.BigDecimal;
import java.util.*;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;

class MarketingQualityControllerTests {
    final MarketingQualityService quality=mock(MarketingQualityService.class);
    final MarketingQualityRefreshService refresh=mock(MarketingQualityRefreshService.class);
    final CurrentUserProvider users=mock(CurrentUserProvider.class);
    final MarketingQualityController controller=new MarketingQualityController(quality,refresh,users,mock(CommandCenterResponseMapper.class));
    @Test void evenAnAuthorizedCallerCannotCertifyItsOwnPaymentMetrics() {
        var evidence=new QualityEvidence(2,QualityEvidence.SOURCE,"PLN","Europe/Warsaw",Instant.now(),true,true,
                BigDecimal.ZERO,BigDecimal.ZERO,BigDecimal.ZERO,BigDecimal.ZERO,null,0L,0L,null,null,null);
        var request=new MarketingQualitySnapshotRequest(LocalDate.now(),"100001",null,null,null,"product","brand",BigDecimal.ZERO,
                BigDecimal.ZERO,BigDecimal.ZERO,null,null,null,0L,0L,0L,null,null,null,evidence);
        assertThatThrownBy(()->controller.ingestSnapshot(UUID.randomUUID(),request)).hasMessageContaining("server sources");
        verifyNoInteractions(quality,refresh);
    }
    @Test void refreshUsesAuthenticatedOwnerAndAccountAndHasWriteRoleGate() throws Exception {
        var id=UUID.randomUUID();when(users.currentUser()).thenReturn(new AuthenticatedUser("actual-owner"));
        controller.refresh(id,new MarketingQualityController.RefreshRequest(LocalDate.of(2026,9,1),LocalDate.of(2026,9,8)));
        verify(refresh).refresh(id,"actual-owner",LocalDate.of(2026,9,1),LocalDate.of(2026,9,8));
        assertThat(MarketingQualityController.class.getDeclaredMethod("refresh",UUID.class,MarketingQualityController.RefreshRequest.class)
                .getAnnotation(PreAuthorize.class).value()).isEqualTo("hasAnyRole('META_ADS_ADMIN','META_ADS_BUYER','META_ADS_SYSTEM')");
    }
}
