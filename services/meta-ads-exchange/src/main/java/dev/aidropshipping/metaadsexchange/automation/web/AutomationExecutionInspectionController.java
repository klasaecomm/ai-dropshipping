package dev.aidropshipping.metaadsexchange.automation.web;

import lombok.RequiredArgsConstructor;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.*;
import dev.aidropshipping.metaadsexchange.automation.application.AutomationExecutionInspectionService;
import dev.aidropshipping.metaadsexchange.meta.application.MetaOperationJournal;
import dev.aidropshipping.metaadsexchange.security.CurrentUserProvider;
import dev.aidropshipping.metaadsexchange.web.dto.AutomationActionExecutionResponse;

import java.util.List;
import java.util.UUID;

@RestController
@RequiredArgsConstructor
@RequestMapping("/api/meta/accounts/{accountId}/automation/recommendations/{id}/execution")
class AutomationExecutionInspectionController {
    private final AutomationExecutionInspectionService inspections;
    private final CurrentUserProvider currentUser;
    private final CommandCenterResponseMapper mapper;
    private final dev.aidropshipping.metaadsexchange.automation.application.AutomationExecutionRecoveryService recovery;

    @PostMapping("/recover")
    @PreAuthorize("hasAnyRole('META_ADS_ADMIN','META_ADS_BUYER')")
    ResponseEntity<?> recover(@PathVariable UUID accountId, @PathVariable UUID id) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(
                recovery.recover(accountId,currentUser.currentUser().userId(),id,null));
    }

    @PostMapping("/close")
    @PreAuthorize("hasAnyRole('META_ADS_ADMIN','META_ADS_BUYER')")
    ResponseEntity<?> close(@PathVariable UUID accountId, @PathVariable UUID id,
            @RequestBody dev.aidropshipping.metaadsexchange.automation.application.AutomationExecutionRecoveryService.Closure input) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(
                recovery.recover(accountId,currentUser.currentUser().userId(),id,input));
    }

    @GetMapping
    @PreAuthorize("hasAnyRole('META_ADS_ADMIN','META_ADS_BUYER','META_ADS_VIEWER')")
    ResponseEntity<InspectionResponse> get(@PathVariable UUID accountId, @PathVariable UUID id) {
        var result = inspections.inspect(accountId, currentUser.currentUser().userId(), id);
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(new InspectionResponse(
                result.execution() == null ? null : mapper.toResponse(result.execution()), result.steps(),recovery.evidence(result.execution())));
    }

    record InspectionResponse(AutomationActionExecutionResponse execution, List<MetaOperationJournal.Step> steps,
            dev.aidropshipping.metaadsexchange.automation.application.AutomationExecutionRecoveryService.Evidence recoveryEvidence) {}
}
