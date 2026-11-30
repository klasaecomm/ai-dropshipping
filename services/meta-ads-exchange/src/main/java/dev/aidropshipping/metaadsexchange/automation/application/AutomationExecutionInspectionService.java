package dev.aidropshipping.metaadsexchange.automation.application;

import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import dev.aidropshipping.metaadsexchange.automation.persistence.AutomationActionExecutionEntity;
import dev.aidropshipping.metaadsexchange.automation.persistence.AutomationActionExecutionRepository;
import dev.aidropshipping.metaadsexchange.meta.application.MetaOperationJournal;

import java.util.List;
import java.util.UUID;

@Service
@RequiredArgsConstructor
public class AutomationExecutionInspectionService {
    private final AutomationRecommendationService recommendations;
    private final AutomationActionExecutionRepository executions;
    private final MetaOperationJournal journal;

    @Transactional(readOnly = true)
    public Inspection inspect(UUID accountId, String owner, UUID recommendationId) {
        recommendations.get(accountId, owner, recommendationId);
        var execution = executions.findFirstByRecommendationIdOrderByCreatedAtAsc(recommendationId).orElse(null);
        if (execution == null) return new Inspection(null, List.of());
        if (!owner.equals(execution.getOwnerUserId()) || !accountId.equals(execution.getMetaAccountId()))
            throw new IllegalStateException("Execution scope does not match recommendation");
        return new Inspection(execution, journal.list(accountId, owner, execution.getIdempotencyKey()));
    }

    public record Inspection(AutomationActionExecutionEntity execution, List<MetaOperationJournal.Step> steps) {}
}
